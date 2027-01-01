"""Report availability for the analysis panel and background queue."""

import os
from functools import lru_cache
from pathlib import Path

import orjson

from . import config, profile, storage
from .report import report_path


@lru_cache(maxsize=32768)
def _identity(path: Path, stamp: int, size: int):
    # Only retain the header, not the potentially large arrays of shots and traces.
    try:
        doc = config.read_json(path)
    except orjson.JSONDecodeError:
        return None
    if not isinstance(doc, dict) or not isinstance(doc.get("summary"), dict):
        return None
    if not all(isinstance(doc.get(key), list) for key in ("duels", "windows", "groups", "rounds")):
        return None
    if type(doc.get("revision")) is not int:
        return None
    return doc.get("mid"), doc.get("pid"), doc.get("aspect"), doc.get("algorithm"), doc["revision"]


def _candidates(mid, queries):
    # A directory scan avoids a stat for each missing player/aspect combination.
    names = {}
    for pid, aspect in queries:
        try:
            names[report_path(mid, pid, aspect).name] = pid, aspect
        except config.UserError:
            continue
    if not names:
        return
    try:
        with os.scandir(config.folder(mid) / "reports") as entries:
            for entry in entries:
                if entry.name not in names:
                    continue
                pid, aspect = names[entry.name]
                try:
                    stat = entry.stat()
                    identity = _identity(Path(entry.path), stat.st_mtime_ns, stat.st_size)
                except OSError:
                    continue
                if identity and identity[:4] == (mid, pid, aspect, config.ANALYSIS):
                    yield mid, pid, aspect, identity[4]
    except OSError:
        return


def ready_by_match(queries):
    """Map match IDs to sets of usable (player, aspect) pairs in one revision snapshot."""
    ready = {mid: set() for mid in queries}
    candidates = [row for mid, pairs in queries.items() for row in _candidates(mid, pairs)]
    if not candidates:
        return ready
    # Read revisions after disk I/O, so a review made during a cold scan invalidates its report.
    sql = "SELECT mid, pid, aspect, rev FROM sessions"
    args = ()
    if len(queries) == 1:
        sql += " WHERE mid=?"
        args = (next(iter(queries)),)
    with storage.connection() as db:
        revisions = {(m, p, a): rev for m, p, a, rev in db.execute(sql, args)}
    for mid, pid, aspect, revision in candidates:
        if revision == revisions.get((mid, pid, aspect), 0):
            ready[mid].add((pid, aspect))
    return ready


def ready_keys(mid, queries):
    return ready_by_match({mid: queries})[mid]


def coverage():
    """Include every active recording, even if it has no reports or known tournament."""
    matches = [m for m in storage.library() if not m["archived"]]
    players = {m["id"]: [p["id"] for p in m.get("players", [])] for m in matches}
    ready = ready_by_match(
        {mid: [(pid, a) for pid in ids for a in config.ASPECTS] for mid, ids in players.items()}
    )
    digests = {m["contentHash"] for m in matches if m.get("contentHash")}
    fixtures = {}
    if digests:
        for catalog in profile.catalogs():
            for digest in digests.intersection(catalog):
                fixtures[digest] = catalog[digest][0]
    result = {}
    for match in matches:
        mid = match["id"]
        fixture = fixtures.get(match.get("contentHash")) or match.get("fixture") or {}
        result[mid] = dict(
            eventId=fixture.get("eventId"),
            event=fixture.get("event"),
            ready={a: [p for p in players[mid] if (p, a) in ready[mid]] for a in config.ASPECTS},
        )
    return result
