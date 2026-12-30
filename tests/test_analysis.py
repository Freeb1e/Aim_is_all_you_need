import math

import numpy as np
import pytest

from aim.config import UserError
from aim.events import burst_groups, first, runs
from aim.geometry import angle, basis, direction, frustum_tangent, in_view, offsets
from aim.global_metrics import circle, jitter_fit, mean_path
from aim.ingest import event_stream
from aim.prepare import mesh_bytes
from aim.timeline import angular_steps


def test_projection_signs_and_aspect():
    axes = basis(0, 0)
    assert np.allclose(axes, [[1, 0, 0], [0, -1, 0], [0, 0, 1]])
    p = direction(-50, 0)
    assert in_view(p, axes, 90, True)
    assert not in_view(p, axes, 90, False)
    assert not in_view(direction(180, 0), axes, 90, True)
    assert np.allclose(offsets(p, axes), [50, 0])
    assert np.allclose(offsets(direction(0, -12), axes), [0, 12])
    h, v = frustum_tangent(90, True)
    hs, vs = frustum_tangent(90, False)
    assert v == vs
    assert h / hs == pytest.approx(4 / 3)
    assert 2 * math.degrees(math.atan(h)) == pytest.approx(106.2602, abs=0.001)
    assert not in_view(p, axes, 40, True)


def test_yaw_seam():
    d = angle(direction(179, 0), direction(-179, 0))
    assert d == pytest.approx(2)
    assert angular_steps(np.array([[179.0, 0.0], [-179.0, 0.0]]))[1, 0] == -2


def test_visibility_and_missing():
    mask = np.array([True, False, True, True, False, False])
    assert first(mask, 0, 5) == 0
    assert first(mask, 0, 5, 2) == 2
    assert first(mask, 0, 1, 2) is None
    assert first(mask, 4, 5) is None
    assert [len(r) for r in runs(np.flatnonzero(mask))] == [1, 2]


def test_stability_removes_linear_drift():
    t = np.arange(32)[None, :] / 64
    flat = np.stack((t * 0, t * 0), axis=-1)
    line = np.stack((t * 12 + 5, t * -8 + 2), axis=-1)
    for data in [flat, line]:
        assert jitter_fit(data, t)[0].max() < 1.0e-8
    noise = 0.25 * np.sin(2 * math.pi * 8 * t)
    line[:, :, 0] += noise
    rms, slope, _ = jitter_fit(line, t)
    assert 0.15 < rms[0, 0] < 0.19
    assert rms[0, 1] < 1.0e-8
    assert slope[0, 1] == pytest.approx(-8)


def test_recoil_reset_and_gap():
    shots = [
        dict(tick=t, weapon=w, recoil=r, ammo=None)
        for t, w, r in [
            (0, "AK-47", 0),
            (7, "AK-47", 1),
            (13, "AK-47", 2),
            (20, "AK-47", 0),
            (45, "AK-47", 0),
            (51, "M4A1-S", 0),
        ]
    ]
    assert [len(g) for g in burst_groups(shots, 1 / 64)] == [3, 1, 1, 1]


def test_mean_not_padded():
    groups = [
        dict(points=[dict(seq=i + 1, view=[k, 1]) for i in range(n)]) for k, n in enumerate([6, 10, 12])
    ]
    path = mean_path(groups, "view")
    assert [path[i - 1]["n"] for i in (5, 8, 11)] == [3, 2, 1]
    assert path[7]["mean"] == [1.5, 1.0]


def test_concentration_invariance():
    x = np.arange(12)[:, None] * np.array([0.6, 0.8])
    a, b = circle(x), circle(x + [18, -3])
    assert (a["r50"], a["r90"]) == (b["r50"], b["r90"])
    assert a["r50"] <= a["r90"]
    assert np.allclose(np.subtract(b["center"], a["center"]), [18, -3])
    assert circle(x[:4])["r50"] is None
    assert circle(x[:8])["r90"] is None


def test_fallback_and_multi_damage():
    raw = {
        "weapon_fire": [
            {"user_steamid": "1", "weapon": "weapon_ak47", "tick": 10, "index": 0},
            {"user_steamid": "1", "weapon": "weapon_smokegrenade", "tick": 11, "index": 1},
        ],
        "player_hurt": [
            {
                "attacker_steamid": "1",
                "user_steamid": x,
                "weapon": "ak47",
                "tick": 10,
                "dmg_health": 30,
                "index": i,
            }
            for i, x in enumerate(("2", "3"))
        ],
    }
    ev = event_stream(raw, dict(number=1, start=1, end=100), 1 / 64, {"1": 2, "2": 3, "3": 3})
    assert len(ev["shots"]) == 1
    one = ev["shots"][0]
    assert one["angles"] is None and one["impacts"] == []
    assert len(one["hits"]) == 2


def test_invalid_map():
    with pytest.raises(UserError):
        mesh_bytes(b"not a valid scene")
