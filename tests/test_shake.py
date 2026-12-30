"""Deterministic camera controls. No local library or generated reports required."""

from types import SimpleNamespace as NS

import numpy as np
import pytest

from aim.shake import analyze_group, measure_motion


def paths(n):
    time = np.arange(n) / 64
    # Opponent strafes, stops, reverses, then stops again.
    yaw = np.interp(time, [0, 0.09, 0.15, 0.34, 0.4, 0.58], [0, 2, 2, -3, -3, 1])
    return time, np.column_stack((yaw, np.zeros_like(time)))


@pytest.mark.parametrize("n,first", [(10, True), (42, False)])
def test_stop_lag_pull_and_repeated_swings(n, first):
    t, target = paths(n)
    lag = target[np.maximum(np.arange(len(t)) - 5, 0)]
    pull = np.column_stack((0.2 * t, -13 * t))
    for camera in (target, lag, target + pull, lag + pull, target * 0, pull):
        assert not measure_motion(camera, target, t, first=first)["abnormal"]
    wobble = target + pull
    wobble[:, 0] += 0.6 * np.sin(2 * np.pi * 12 * t)
    assert measure_motion(wobble, target, t, first=first)["abnormal"]


def test_a_single_correction_is_not_repeated_shake_and_wrap_is_safe():
    t, target = paths(40)
    view = target * 0
    view[:, 0] = np.interp(t, [0, 0.15, 0.25, 0.65], [0, 3, 1, 1])
    assert not measure_motion(view, target, t)["abnormal"]
    assert measure_motion(target, target, t)["amplitude"] == 0
    assert measure_motion(view * 0, target, t)["reversalsPerSecond"] == 0


def fixture():
    n = 50
    ticks = np.arange(n)
    time = ticks / 64
    yes = np.ones(n, bool)
    no = ~yes
    tape = NS(
        step_time=1 / 64,
        interval=1 / 64,
        time=time,
        n=n,
        tick=int,
        index=int,
        offset=lambda i, dt: max(0, i + int(np.ceil(dt * 64))),
        good=yes.copy(),
        ev={"hits": []},
    )
    yaw = np.interp(time, [0, 0.15, 0.20, 0.4, 0.55], [179, 181, 181, 178, 178])
    chest = np.column_stack((np.cos(np.radians(yaw)), np.sin(np.radians(yaw)), np.zeros(n))) * 600
    target = NS(
        pid="other",
        present=yes.copy(),
        valid=yes.copy(),
        feet=chest,
        body=lambda sl: np.repeat(chest[sl, None, :], 2, axis=1),
    )
    actor = NS(
        pid="self",
        valid=yes.copy(),
        alive=yes.copy(),
        gun=np.repeat("AK-47", n),
        feet=np.zeros((n, 3)),
        fov=np.full(n, 90),
        zoom_unknown=no.copy(),
        air=no.copy(),
        turn=np.zeros(n),
        shots=[],
        eye=np.zeros((n, 3)),
        angles=np.column_stack(((yaw + 180) % 360 - 180, np.maximum(0, time - 0.15625) * 9)),
    )
    sights = {target.pid: NS(target=target, clean=yes.copy())}
    points = [
        dict(target=target.pid, tick=tick, onTarget=True, ambiguous=False, postKill=False, fire=[tick, -tick])
        for tick in (10, 16, 22, 28, 34, 40)
    ]
    group = dict(start=10, end=40, count=len(points), weapon="AK-47", points=points, transfer=False)
    return tape, actor, sights, group


def test_exact_tracking_across_180_and_smooth_vertical_compensation():
    args = fixture()
    phases = analyze_group(*args)
    assert phases["first"]["abnormal"] is False
    assert phases["first"]["end"] == 10
    assert phases["spray"]["abnormal"] is False
    assert phases["spray"]["amplitude"] < 0.001
    assert phases["spray"]["changeOfDirection"]
    for point in args[-1]["points"]:
        point["fire"] = None
    assert analyze_group(*args) == phases


def test_separate_phases_and_post_kill_truncation():
    tape, actor, sights, group = fixture()
    group["points"][-1]["postKill"] = True
    actor.angles[35:, 1] += np.array([12, -9, 8] * 5)
    result = analyze_group(tape, actor, sights, group)
    assert result["spray"]["end"] == 34
    assert result["spray"]["abnormal"] is False
    group.update(count=1, points=group["points"][:1], end=10)
    assert analyze_group(tape, actor, sights, group)["spray"] is None


@pytest.mark.parametrize("case", ["lost", "gap", "transfer", "ambiguous", "hurt", "short", "unknown"])
def test_uncertain_sprays_stay_out_of_denominator(case):
    tape, actor, sights, group = fixture()
    if case == "lost":
        sights["other"].clean[20] = False
    elif case == "gap":
        tape.good[15] = False
    elif case == "transfer":
        group["transfer"] = True
    elif case == "ambiguous":
        group["points"][1]["ambiguous"] = True
    elif case == "hurt":
        tape.ev["hits"].append(dict(target=actor.pid, tick=21))
    elif case == "short":
        group.update(count=2, points=group["points"][:2], end=16)
    elif case == "unknown":
        sights = {}
    result = analyze_group(tape, actor, sights, group)
    spray = result["spray"]
    assert spray["reason"]
    assert spray["abnormal"] is None and spray["amplitude"] is None and spray["reversalsPerSecond"] is None
    if case != "unknown":
        assert result["first"]["abnormal"] is False
