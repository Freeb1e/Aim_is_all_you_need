"""Small transactional catalog. Demo sources remain read-only."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import UTC, datetime

import orjson

from .config import DATA, SCHEMA, UserError, ensure_data, folder, read_json


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


@contextmanager
def connection():
    db = sqlite3.connect(DATA / "library.sqlite3", timeout=10)
    db.row_factory = sqlite3.Row
    try:
        with db:
            yield db
    finally:
        db.close()


def initialize():
    ensure_data()
    with connection() as db:
        db.executescript("""
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS matches (
                id TEXT PRIMARY KEY, signature TEXT NOT NULL, created TEXT NOT NULL,
                source TEXT NOT NULL, label TEXT NOT NULL, version INTEGER NOT NULL,
                notes TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS known_file ON matches(signature);
            CREATE TABLE IF NOT EXISTS reviews (
                mid TEXT, pid TEXT, aspect TEXT, duel TEXT, data TEXT NOT NULL,
                updated TEXT NOT NULL, PRIMARY KEY (mid, pid, aspect, duel)
            );
            CREATE TABLE IF NOT EXISTS sessions (
                mid TEXT, pid TEXT, aspect TEXT, rev INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(mid, pid, aspect)
            );
        """)
        # Imports can initialize the same catalog concurrently. Serialize the migration check.
        db.execute("BEGIN IMMEDIATE")
        columns = {row["name"] for row in db.execute("PRAGMA table_info(matches)")}
        if "archived" not in columns:
            db.execute("ALTER TABLE matches ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
        if "preferred" not in columns:
            db.execute("ALTER TABLE matches ADD COLUMN preferred INTEGER NOT NULL DEFAULT 0")


def signature(filename: str, size: int, modified: int) -> str:
    # Older libraries used this metadata hint before content signatures.
    return f"{filename.casefold()}|{size}|{modified}"


def existing(sig):
    with connection() as db:
        rows = db.execute(
            "SELECT id FROM matches WHERE signature=? AND version=? "
            "ORDER BY archived, preferred DESC, created, rowid",
            (sig, SCHEMA),
        )
        return next((r["id"] for r in rows if (folder(r["id"]) / "meta.json").exists()), None)


def legacy_candidates(size):
    """Only pre-fingerprint recordings can need a one-time match by parsed events."""
    with connection() as db:
        rows = db.execute(
            "SELECT id FROM matches WHERE version=? AND signature LIKE ? "
            "ORDER BY archived, preferred DESC, created, rowid",
            (SCHEMA, f"%|{size}|%"),
        ).fetchall()
    for row in rows:
        try:
            yield read_json(folder(row["id"]) / "meta.json")
        except (OSError, orjson.JSONDecodeError):
            continue


def remember_content(mid, sig):
    with connection() as db:
        db.execute(
            "UPDATE matches SET signature=? WHERE id=? AND version=? AND signature NOT LIKE 'sha256:%'",
            (sig, mid, SCHEMA),
        )


def register(mid, sig, source, label):
    with connection() as db:
        db.execute(
            "INSERT INTO matches (id,signature,created,source,label,version) VALUES(?,?,?,?,?,?)",
            (mid, sig, now(), source, label, SCHEMA),
        )


def metadata(mid):
    with connection() as db:
        row = db.execute("SELECT * FROM matches WHERE id=? AND version=?", (mid, SCHEMA)).fetchone()
    if not row:
        raise UserError("比赛尚未导入，或缓存需要重新生成")
    return _metadata(row)


def _metadata(row):
    path = folder(row["id"]) / "meta.json"
    if not path.is_file():
        raise UserError("比赛尚未导入，或缓存需要重新生成")
    return {
        **read_json(path),
        "contentHash": row["signature"].removeprefix("sha256:")
        if row["signature"].startswith("sha256:")
        else None,
        "source": row["source"],
        "label": row["label"],
        "created": row["created"],
        "notes": row["notes"],
        "archived": bool(row["archived"]),
        "preferred": bool(row["preferred"]),
    }


def library():
    with connection() as db:
        records = db.execute(
            "SELECT * FROM matches WHERE version=? ORDER BY created DESC, rowid DESC", (SCHEMA,)
        ).fetchall()
    rows = []
    for record in records:
        try:
            rows.append(_metadata(record))
        except (UserError, OSError, orjson.JSONDecodeError):
            continue
    return rows


def change_library_state(ids: list[str], action: str):
    if not ids or len(set(ids)) != len(ids):
        raise UserError("请选择录像，每份录像只能选择一次")
    if action not in ("archive", "restore", "prefer"):
        raise UserError("无效的录像操作")
    if any(not (folder(mid) / "meta.json").is_file() for mid in ids):
        raise UserError("录像不存在，请刷新录像库后重试")
    with connection() as db:
        if action == "prefer":
            # The caller supplies the duplicate group with its chosen recording first.
            result = db.executemany(
                "UPDATE matches SET preferred=? WHERE id=? AND version=?",
                ((mid == ids[0], mid, SCHEMA) for mid in ids),
            )
            db.execute("UPDATE matches SET archived=0 WHERE id=? AND version=?", (ids[0], SCHEMA))
        else:
            result = db.executemany(
                "UPDATE matches SET archived=? WHERE id=? AND version=?",
                ((action == "archive", mid, SCHEMA) for mid in ids),
            )
        if result.rowcount != len(ids):
            raise UserError("录像不存在，请刷新录像库后重试")


def change_metadata(mid, label, source, notes):
    with connection() as db:
        db.execute("UPDATE matches SET label=?,source=?,notes=? WHERE id=?", (label, source, notes, mid))
    return metadata(mid)


def session(mid, pid, aspect):
    key = (mid, pid, aspect)
    with connection() as db:
        db.execute("BEGIN")
        row = db.execute("SELECT rev FROM sessions WHERE mid=? AND pid=? AND aspect=?", key).fetchone()
        items = db.execute("SELECT duel,data FROM reviews WHERE mid=? AND pid=? AND aspect=?", key)
        return (row["rev"] if row else 0), {r["duel"]: orjson.loads(r["data"]) for r in items}


def change_review(mid, pid, aspect, duel, data, revision):
    key = (mid, pid, aspect)
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("INSERT OR IGNORE INTO sessions(mid,pid,aspect) VALUES(?,?,?)", key)
        result = db.execute(
            "UPDATE sessions SET rev=rev+1 WHERE mid=? AND pid=? AND aspect=? AND rev=?", (*key, revision)
        )
        if not result.rowcount:
            raise UserError("这份报告已更新，请刷新后再修改")
        if data:
            db.execute(
                "INSERT OR REPLACE INTO reviews VALUES(?,?,?,?,?,?)",
                (*key, duel, orjson.dumps(data).decode(), now()),
            )
        else:
            db.execute("DELETE FROM reviews WHERE mid=? AND pid=? AND aspect=? AND duel=?", (*key, duel))
    return revision + 1
