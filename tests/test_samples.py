"""Opt-in local acceptance fixtures. Unknown matches are never substituted as samples."""

import numpy as np
import orjson
import pytest

from aim import storage
from aim.config import DATA, MESH, folder, read_json
from aim.geometry import direction, world
from aim.replay import clip
from aim.report import analyze

pytestmark = pytest.mark.samples


@pytest.fixture(scope="module")
def game():
    if not (DATA / "library.sqlite3").is_file() or not MESH.is_file():
        pytest.skip("Import the sample demos first")
    for m in storage.library():
        if m["filename"] == "spirit-vs-mouz-m2-mirage.dem":
            return m
    pytest.skip("Optional Spirit vs MOUZ fixture not imported")


def test_round_counts(game):
    for m in storage.library():
        known = {
            "g2-vs-aurora-m3-mirage.dem": (14, 1521),
            "mouz-vs-vitality-m2-mirage.dem": (20, 2005),
            "spirit-vs-mouz-m2-mirage.dem": (24, 2342),
        }
        if m["filename"] not in known:
            continue
        n, r = known[m["filename"]]
        assert len(m["rounds"]) == sum(m["score"]) == n
        assert m["rawCounts"]["fire_bullets"] == r
        assert m["rawCounts"]["bullet_impact"] == 0
        assert m["interval"] == pytest.approx(1 / 64)
        if n == 14:
            burst = read_json(folder(m["id"]) / "13.json")["shots"]
            assert all(
                any(s["tick"] == tick and s["weapon"] == "Glock-18" for s in burst)
                for tick in (128949, 128952, 128955)
            )


def test_r7(game):
    who = {p["name"]: p["id"] for p in game["players"]}
    actor, opponent = who["donk"], who["xertioN"]
    r = analyze(game["id"], actor, "16:9", force=True)
    if r["revision"]:
        pytest.skip("This report has local manual reviews")
    duel = next(d for d in r["duels"] if d["eventTicks"]["death"] == 55395)
    assert duel["round"] == 7 and duel["target"] == opponent
    assert duel["outcome"] == "kill" and duel["front"] == "side" and not duel["returned"]
    assert duel["eventTicks"]["fire"] == 55350 and duel["eventTicks"]["hit"] == 55363
    assert len(duel["shots"]) == 8 and duel["hitShots"] == 5
    assert r["summary"]["impactCount"] == 0
    assert r["summary"]["gunShots"] == next(x["shots"] for x in game["players"] if x["id"] == actor)
    assert all(o["usable"] <= o["held"] for o in r["rounds"])
    assert all(s["startMs"] is None for s in r["duels"] if s["already"])
    c = clip(game["id"], actor, "16:9", 7, 55264, 55428, opponent)
    orjson.dumps(c, option=orjson.OPT_SERIALIZE_NUMPY)
    k = c["ticks"].index(55395)
    player = next(x for x in c["players"] if x["pid"] == actor)
    angle = player["frames"][k, 3:5]
    shot = next(s for s in c["shots"] if s["tick"] == 55395)
    assert angle[1] - shot["angles"][1] == pytest.approx(4.89, abs=0.01)
    dist = world().distance(np.array([shot["origin"]]), direction(*angle)[None])[0]
    assert dist == pytest.approx(573, abs=1)
    assert dist < c["targetData"][k, 3] < shot["wall"]
    assert c["targetData"][k, 4] > 0
    assert c["camera"][0][0] != 0
    assert np.all(c["altView"][:, 0] <= c["targetData"][:, 4])
    assert all(d["activeMs"] <= d["durationMs"] for d in r["duels"])
    assert duel["triggerMs"] == -156 and duel["hitSeq"] == 3
    assert duel["split"]["rotation"] > 0 and duel["split"]["translation"] < 0


def test_scope_shot_follows_previous_zoom_only_on_firing_tick(game):
    from aim.timeline import Tape

    shot_count = 0
    for rd in game["rounds"]:
        t = Tape(game, rd["number"])
        for p in t.players.values():
            for i in np.flatnonzero(p.scope_shot):
                assert p.scoped[i - 1] and not p.scoped[i]
                assert p.fov[i] == p.fov[i - 1] < 90
                assert p.raw_fov[i] in (0, 90)
                assert t.good[i] and any(t.index(s["tick"]) == i for s in p.shots)
                shot_count += 1
    assert shot_count > 0


def test_replay_visibility_masks_match_both_aspects(game):
    pid = next(p["id"] for p in game["players"] if p["name"] == "donk")
    target = next(p["id"] for p in game["players"] if p["name"] == "xertioN")
    args = 7, 55270, 55420, target
    wide = clip(game["id"], pid, "16:9", *args)
    narrow = clip(game["id"], pid, "4:3", *args)
    assert len(wide["probes"]) == 10
    assert tuple(wide["probes"][0]) == (0, 64, 18)
    for sample, alt, other in zip(wide["targetData"], wide["altView"], narrow["targetData"], strict=True):
        assert int(sample[11]).bit_count() == sample[4]
        assert int(other[11]).bit_count() == other[4]
        assert list(alt) == [other[4], other[5], other[9], other[11]]
        assert int(sample[11]) & int(alt[-1]) == alt[-1]
    assert np.max(wide["targetData"][:, 11]) == 1023


def test_high_explosive_kill_does_not_create_a_gunfight(game):
    pid = next(p["id"] for p in game["players"] if p["name"] == "donk")
    ev = read_json(folder(game["id"]) / "14.json")
    thrown = next(d for d in ev["deaths"] if d["tick"] == 122842 and d["pid"] == pid)
    assert thrown["weapon"] == "hegrenade"
    doc = analyze(game["id"], pid, "16:9")
    assert not any(
        d["target"] == thrown["target"] and d["start"] <= 122842 <= d["end"]
        for d in doc["duels"]
        if not d["review"]
    )
    assert sum(r["kills"] for r in doc["rounds"]) == 19
