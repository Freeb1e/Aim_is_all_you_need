from types import SimpleNamespace as Obj

import numpy as np
import pytest

from aim import kinematics
from aim.geometry import direction, smoke_intersects
from aim.kinematics import angular_velocity, edge_allowance, motion_split
from aim.metrics import overshoot, stable_at


class Clock:
    def __init__(self, n):
        self.time = np.arange(n) / 64
        self.n = n
        self.good = np.ones(n, bool)

    def offset(self, i, sec):
        return min(self.n - 1, max(0, int(np.searchsorted(self.time, self.time[i] + sec))))

    def tick(self, i):
        return 10000 + i

    def ms(self, i, j):
        return round((self.time[i] - self.time[j]) * 1000)


def crossing(x, vertical=None, own=None, hidden=None):
    n = len(x)
    y = np.zeros(n) if vertical is None else np.asarray(vertical)
    xy = np.column_stack((x, y))
    if own is None:
        own = xy[0] - xy
    good = np.ones(n, bool)
    if hidden is not None:
        good[hidden] = False
    sight = Obj(xy=xy, radius=np.full(n, 0.50), head=good, clean=good)
    return overshoot(Clock(n), Obj(path=own), sight, 1, n - 1)


def test_overshoot_requires_reversal_and_real_proximity():
    series = [3, 2, 0.3, -0.7, -1.2, -0.8, -0.2]
    assert crossing(series) == (0.7, 31, 10004)
    assert crossing([3, 2, 1, 0.4, -0.2, -0.4, -0.1])[0] == 0
    assert crossing(series, vertical=[0, 2, 3, 3, 2, 3, 2])[0] is None
    assert crossing(series, hidden=4)[0] is None
    assert crossing(series, own=np.zeros((7, 2)))[0] is None
    assert crossing([3, 2, 1, 0.4, -0.2, -0.8, -1])[0] is None


@pytest.mark.parametrize(
    "look,heading,rotation,translation",
    [
        ([0, 0], [-4, 0], 0, 4),
        ([0, -4], [-4, -4], 4, 0),
        ([0, -2], [-4, -2], 2, 2),
    ],
)
def test_motion_split(look, heading, rotation, translation):
    actor = Obj(eye=np.zeros((2, 3)), forward=direction(look, [0, 0]))
    points = direction(heading, [0, 0]) * 1000
    sight = Obj(
        target=Obj(body=lambda i: np.repeat(points[:, None, :], 10, axis=1)),
        clean=np.array([True, True]),
        mask=np.array([1, 1]),
    )
    split = motion_split(actor, sight, 0, 1)
    assert split["rotation"] == rotation
    assert split["translation"] == translation
    assert (split["passive"] is not None) == (rotation == 0)


def test_occluder_margin_requires_a_consistent_edge(monkeypatch):
    actor = Obj(eye=np.zeros((1, 3)), angles=np.zeros((1, 2)))
    target = Obj(eye=np.array([[800.0, -9.0, 0.0]]))

    class Corner:
        def distance(self, eye, ray):
            # Solid to the left of a vertical edge half a degree left of center.
            return np.where(ray[..., 1] > 0.009, 300.0, 2000.0)

    monkeypatch.setattr(kinematics, "world", Corner)
    result = edge_allowance(actor, target, 0)
    assert result["open"] == "right"
    assert result["margin"] == pytest.approx(0.516, abs=0.05)
    assert result["depth"] == 300
    monkeypatch.setattr(kinematics, "world", lambda: Obj(distance=lambda e, r: np.ones(r.shape[:2]) * 2000))
    assert edge_allowance(actor, target, 0) is None


def test_stable_samples_cannot_bridge_gaps():
    t = Clock(6)
    t.good[3] = False
    valid = np.array([0, 0, 1, 1, 0, 1], bool)
    assert stable_at(t, valid, 0, 5) is None
    valid[4] = True
    assert stable_at(t, valid, 0, 5) == 3
    t.good[3] = True
    assert stable_at(t, valid, 0, 5) == 2


def test_relative_motion_wraps_at_yaw_seam():
    t = Clock(2)
    shooter = Obj(eye=np.zeros((2, 3)))
    enemy = Obj(eye=direction([179, -179], [0, 0]) * 700)
    assert angular_velocity(t, shooter, enemy, 0, 1) == -128
    t.good[1] = False
    assert angular_velocity(t, shooter, enemy, 0, 1) is None


def test_smoke_has_both_spatial_and_temporal_bounds():
    eyes = np.array([[0.0, 0.0, 60.0]] * 4)
    heads = np.array([[1000, 0, 60], [1000, 0, 60], [250, 0, 60], [1000, 0, 60]])
    puffs = [{"start": 5, "end": 10, "pos": [500.0, 0.0, 0.0]}]
    assert smoke_intersects(eyes, heads, np.array([4, 6, 8, 11]), puffs).tolist() == [
        False,
        True,
        False,
        False,
    ]
