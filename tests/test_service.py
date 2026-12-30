"""API edge cases use disposable catalogs only."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from aim import audit, config, ingest, jobs, server, storage


@pytest.fixture()
def library(tmp_path, monkeypatch):
    monkeypatch.setenv("AIM_DATA_DIR", str(tmp_path))
    for module in (config, jobs, storage, server):
        monkeypatch.setattr(module, "DATA", tmp_path)
    monkeypatch.setattr(audit, "ROOT", tmp_path / "audit")
    monkeypatch.setattr(server, "SAMPLES", tmp_path / "source")
    queue = jobs.Jobs()
    monkeypatch.setattr(server, "jobs", queue)
    storage.initialize()
    yield tmp_path
    queue.close()


@pytest.fixture()
def api(library):
    with TestClient(server.app) as client:
        yield client


def test_invalid_input_never_enters_library(api, library, monkeypatch):
    assert api.get("/api/health").status_code == 200
    assert api.get("/api/library").json()["matches"] == []
    assert api.get("/api/health", headers={"Host": "invalid.test"}).status_code == 400
    assert (
        api.post(
            "/api/import?filename=a.dem", content=b"x" * 1200, headers={"Origin": "https://other.invalid"}
        ).status_code
        == 403
    )
    assert api.post("/api/import?filename=match.rar", content=b"abc").status_code == 400
    assert api.post("/api/import?filename=tiny.dem", content=b"").status_code == 400
    monkeypatch.setattr(server, "MAX_UPLOAD", 1024)
    assert api.post("/api/import?filename=big.dem", content=b"x" * 1025).status_code == 400
    assert not list((library / "incoming").iterdir())
    assert api.get("/api/report/abc/12?aspect=1:1").status_code == 422
    assert api.get("/api/jobs/missing").status_code == 400
    assert api.get("/api/library").json()["matches"] == []


def test_library_state_migrates_and_persists_without_changing_recordings(api, library, monkeypatch):
    # Simulate an existing catalog containing two recordings from a previous release.
    old = library / "legacy"
    monkeypatch.setattr(storage, "DATA", old)
    monkeypatch.setattr(config, "DATA", old)
    config.ensure_data()
    with storage.connection() as db:
        db.execute("""
            CREATE TABLE matches (
                id TEXT PRIMARY KEY, signature TEXT NOT NULL, created TEXT NOT NULL,
                source TEXT NOT NULL, label TEXT NOT NULL, version INTEGER NOT NULL,
                notes TEXT NOT NULL DEFAULT ''
            )
        """)
    for mid in ("one", "two"):
        config.write_json(config.folder(mid) / "meta.json", {"id": mid})
        storage.register(mid, "same", "perfect", "录像")
    storage.initialize()

    def state():
        rows = api.get("/api/library").json()["matches"]
        return {row["id"]: (row["archived"], row["preferred"]) for row in rows}

    def update(action, ids):
        return api.put("/api/library/state", json={"ids": ids, "action": action})

    assert state() == {"one": (False, False), "two": (False, False)}
    assert update("prefer", ["one", "two"]).json() == {"ok": True}
    assert update("archive", ["one", "two"]).json() == {"ok": True}
    assert update("prefer", ["two", "one"]).json() == {"ok": True}
    storage.initialize()
    assert state() == {"one": (True, False), "two": (False, True)}
    assert update("restore", ["one"]).json() == {"ok": True}
    assert update("archive", []).status_code == 422
    assert update("delete", ["one"]).status_code == 422
    assert update("prefer", ["one", "one"]).status_code == 400
    # The second update fails in SQL after the first row has already been touched.
    config.write_json(config.folder("unknown") / "meta.json", {"id": "unknown"})
    assert update("archive", ["one", "unknown"]).status_code == 400
    assert state() == {"one": (False, False), "two": (False, True)}
    for mid in ("one", "two"):
        assert config.read_json(config.folder(mid) / "meta.json") == {"id": mid}


def test_read_only_fixture_and_unsupported_map(library, monkeypatch):
    source = library / "other.dem"
    raw = b"PBDEMS2\0" + b"\0" * 2048
    source.write_bytes(raw)

    class OtherMap:
        def __init__(self, p):
            pass

        def parse_header(self):
            return {"map_name": "maps/de_nuke.vpk"}

    monkeypatch.setattr(ingest, "DemoParser", OtherMap)
    with pytest.raises(config.UserError, match="de_nuke"):
        ingest.ingest(source, mid="temp")
    assert not storage.library()
    assert source.read_bytes() == raw


def test_cancellation_removes_only_queued_upload(api, library):
    userfile = library / "important.dem"
    userfile.write_bytes(b"local original")
    data = api.post("/api/import?filename=sample.dem", content=b"x" * 2048).json()
    jid = data["id"]
    resp = api.delete("/api/jobs/" + jid)
    assert resp.json()["state"] == "cancelled"
    server.jobs.close()
    assert not (library / "incoming" / (jid + ".dem")).exists()
    assert api.get("/api/jobs/" + jid).json()["state"] == "cancelled"
    assert userfile.read_bytes() == b"local original"
    assert not storage.library()


def test_folder_scan_and_local_job_reuse_content(api, library, monkeypatch):
    import time

    from aim import demo_folder

    monkeypatch.setattr(demo_folder, "ROOT", library)
    root = library / "PRODEMO"
    sub = root / "match"
    sub.mkdir(parents=True)
    original = root / "a.dem"
    original.write_bytes(b"PBDEMS2\0" + b"\0" * 2048)
    (root / "archive.rar").write_bytes(b"not a demo")
    copy = sub / "renamed.DEM"
    copy.write_bytes(original.read_bytes())
    direct = "/api/import/folder"
    request = {"directory": "PRODEMO", "recursive": False}
    top = api.post(direct + "/scan", json=request).json()
    assert [item["relative"] for item in top["files"]] == ["a.dem"]
    assert top["skipped"] == 1
    request.update(directory=str(root), recursive=True)
    preview = api.post(direct + "/scan", json=request).json()
    assert [item["relative"] for item in preview["files"]] == ["a.dem", "match/renamed.DEM"]
    item = {**preview["files"][1], "directory": str(root)}
    for invalid in ("../a.dem", "match/../a.dem", str(original), "test.zip", "movie.dem:other.dem"):
        assert api.post(direct, json={**item, "relative": invalid}).status_code == 400
    assert api.post(direct, json={**item, "modified": 1}).status_code == 400
    assert api.post(direct + "/scan", json={"directory": str(original)}).status_code == 400

    mid = "recorded"
    before = dict(id=mid, filename=original.name, players=[{"rwsTotal": 1}])
    config.write_json(config.folder(mid) / "meta.json", before)
    storage.register(mid, ingest.recording_signature(original, original.stat()), "hltv", "first")
    storage.change_metadata(mid, "first", "hltv", "review")
    storage.change_library_state([mid], "archive")
    result = api.post(direct, json={**item, "source": "other"}).json()
    for _ in range(150):
        if result["state"] in ("done", "error"):
            break
        time.sleep(0.1)
        result = api.get("/api/jobs/" + result["id"]).json()
    assert result["state"] == "done" and result["duplicate"] and result["mid"] == mid, result
    [stored] = storage.library()
    assert stored["source"] == "hltv" and stored["notes"] == "review" and stored["archived"]
    assert config.read_json(config.folder(mid) / "meta.json") == before
    assert copy.read_bytes() == original.read_bytes()


def test_same_name_size_and_date_do_not_mask_changed_content(library, monkeypatch):
    path = library / "same.dem"
    path.write_bytes(b"PBDEMS2\0" + b"\0" * 2048)
    stat = path.stat()
    config.write_json(config.folder("one") / "meta.json", dict(id="one", players=[]))
    sig = ingest.recording_signature(path, stat)
    storage.register("one", sig, "auto", "A")
    assert ingest.ingest(path)["id"] == "one"

    def parse(_):
        raise config.UserError("parser reached")

    monkeypatch.setattr(ingest, "DemoParser", parse)
    with pytest.raises(config.UserError, match="parser reached"):
        ingest.ingest(path, force=True)
    path.write_bytes(path.read_bytes()[:-1] + b"1")
    with pytest.raises(config.UserError, match="parser reached"):
        ingest.ingest(path, modified=stat.st_mtime_ns // 1_000_000)
    assert storage.existing(sig) == "one"


def test_cache_identity_and_concurrent_annotations(library):
    sig = storage.signature("Match.DEM", 222, 777)
    assert sig == storage.signature("match.dem", 222, 777)
    assert sig != storage.signature("match.dem", 223, 777)
    assert sig != storage.signature("match.dem", 222, 778)
    key = ("abc", "42", "4:3")
    storage.change_review(*key, "d1", {"mode": "flick"}, 0)
    with pytest.raises(config.UserError):
        storage.change_review(*key, "d1", None, 0)
    assert storage.session(*key) == (1, {"d1": {"mode": "flick"}})
    assert storage.session("abc", "42", "16:9") == (0, {})
    storage.change_review(*key, "d1", None, 1)
    assert storage.session(*key) == (2, {})


def test_reimport_backfills_scoreboard_in_place(library, monkeypatch):
    original = library / "original.dem"
    original.write_bytes(b"PBDEMS2\0" + b"\0" * 2048)
    mid = "previous"
    base = config.folder(mid)
    players = [dict(id=pid, rounds=3, kills=1, deaths=2) for pid in ("a", "b", "c", "d")]
    rounds = [
        dict(number=1, start=20, end=30, winner="CT", reason="t_killed"),
        dict(number=2, start=40, end=50, winner="T", reason="bomb_exploded"),
        dict(number=3, start=60, end=70, winner="CT", reason="bomb_defused"),
    ]
    config.write_json(base / "meta.json", dict(id=mid, players=players, rounds=rounds))
    for r in rounds:
        config.write_json(base / f"{r['number']}.json", dict(sides=dict(a=3, b=3, c=2, d=2)))
    storage.register(mid, storage.signature(original.name, original.stat().st_size, 42), "perfect", "已有")

    def hurt(tick, attacker, victim, points, health, weapon="ak47"):
        return dict(
            tick=tick,
            attacker_steamid=attacker,
            user_steamid=victim,
            dmg_health=points,
            health=health,
            weapon=weapon,
        )

    raw = dict(
        player_death=[
            dict(tick=24, attacker_steamid="b", user_steamid="c", assister_steamid="a"),
        ],
        player_hurt=[
            hurt(15, "a", "d", 100, 0),  # Warmup before the first formal round.
            hurt(20, "c", "c", 20, 80),
            hurt(21, "c", "a", 60, 40),
            hurt(22, "a", "c", 40, 40, "hegrenade"),
            hurt(24, "b", "c", 120, 0),
            hurt(44, "c", "a", 25, 75),
            hurt(45, "d", "a", 75, 0),
            hurt(50, "c", "b", 100, 0, "planted_c4"),
        ],
        bomb_planted=[dict(tick=41, user_steamid="c")],
        bomb_exploded=[dict(tick=50, user_steamid="c")],
        bomb_defused=[dict(tick=70, user_steamid="b")],
    )
    monkeypatch.setattr(ingest, "DemoParser", str)
    reads = []

    def events(path, names):
        assert names == ingest.SCOREBOARD_EVENTS
        reads.append(path)
        return raw

    monkeypatch.setattr(ingest, "read_events", events)
    upgraded = ingest.ingest(original, modified=42)
    assert upgraded["id"] == mid and upgraded["label"] == "已有"
    assert [(p["assists"], p["damage"], p["rwsTotal"]) for p in upgraded["players"]] == [
        (1, 40, 85.0),
        (0, 40, 115.0),
        (0, 85, 47.5),
        (0, 75, 52.5),
    ]
    assert all((p["rounds"], p["kills"], p["deaths"]) == (3, 1, 2) for p in upgraded["players"])
    assert ingest.ingest(original, modified=42) == upgraded
    assert reads == [str(original)]
    assert len(storage.library()) == 1


def test_audit_answers_are_separate_and_blinded(api, library):
    config.write_json(
        config.folder("sample") / "meta.json",
        dict(id="sample", players=[dict(id="p", squad=0), dict(id="q", squad=1)]),
    )
    storage.register("sample", "s", "hltv", "fixture")
    config.write_json(
        audit.ROOT / "deck.json",
        dict(
            algorithm=config.ANALYSIS,
            aspect="16:9",
            items=[
                dict(
                    id="C01",
                    mid="sample",
                    pid="p",
                    kind="case",
                    key=dict(target="q", mode="flick"),
                    stratum="flick",
                )
            ],
        ),
    )
    public = api.get("/api/audit").json()
    assert "key" not in public["items"][0] and "stratum" not in public["items"][0]
    assert api.get("/api/audit/result").json()["cases"] == {"total": 1}
    body = dict(revision=0, decision="yes", entries=[dict(target="p", mode="hold")])
    assert api.put("/api/audit/C01", json=body).status_code == 400
    body["entries"][0]["target"] = "q"
    assert api.put("/api/audit/C01", json=body).json()["revision"] == 1
    assert api.put("/api/audit/C01", json=body).status_code == 400
    assert api.get("/api/audit/result").json()["confusion"] == {"hold": {"flick": 1}}
    assert storage.session("sample", "p", "16:9") == (0, {})


def test_continuous_matching_and_uncertainty():
    def entry(start, end, pid="A"):
        return dict(target=pid, start=start, end=end)

    pred = [entry(2, 14), entry(5, 9), entry(50, 55)]
    actual = [entry(3, 7), entry(12, 13), entry(55, 60, "B")]
    assert audit.match_round(pred, actual, 0) == {0: 1, 1: 0}
    assert len(audit.match_round([entry(1, 2)], [entry(5, 7)], 3)) == 1
    data = dict(
        algorithm=4,
        aspect="16:9",
        items=[
            dict(id="R1", kind="round", key=pred, interval=0.125),
            dict(id="R2", kind="round", key=pred, interval=0.125),
            dict(id="C1", kind="case", key={}),
        ],
    )
    answer = dict(
        R1=dict(decision="complete", entries=actual),
        R2=dict(decision="draft", entries=[]),
        C1=dict(decision="unsure"),
    )
    score = audit.score(data, answer)
    assert score["rounds"] == dict(total=2, reviewed=1, tp=2, fp=1, fn=1)
    assert score["cases"] == dict(total=1, reviewed=1, uncertain=1)
    assert {item["reason"] for item in score["differences"]} == {"extra", "missed"}


def test_map_override_is_reversible_and_respects_other_exclusions(library, monkeypatch):
    from aim import report

    path = library / "baseline.json"
    rows = [
        dict(timed=False, estimate=ok, ignored=skip, flags=flags, shots=[], outcome="contact")
        for ok, skip, flags in [
            (True, False, ["map"]),
            (False, False, ["map", "smoke"]),
            (True, True, ["map"]),
        ]
    ]
    for row in rows:
        row.update(dict.fromkeys("startError fireMs entryMs acquireMs turnSpeed startMs firstSpeed overshoot".split()))
    config.write_json(path, dict(revision=1, duels=rows, groups=[], windows=[], rounds=[], summary={"timed": 0}))
    monkeypatch.setattr(report, "report_path", lambda *args: path)
    monkeypatch.setattr(storage, "session", lambda *args: (1, {}))
    args = ("demo", "player", "16:9")
    relaxed = report.cached_report(*args, ignore_map=True)
    assert relaxed["summary"]["timed"] == 1
    assert relaxed["duels"][0]["flags"] == ["map"]
    assert not relaxed["duels"][1]["timed"]
    assert report.cached_report(*args)["summary"]["timed"] == 0
