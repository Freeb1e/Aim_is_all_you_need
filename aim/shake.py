"""Firing-window oscillation of the recorded camera, relative to one visible opponent."""

from __future__ import annotations

import numpy as np

from .timeline import angular_steps

SWING = 0.04  # degrees, minimum excursion for a reversal
RMS_LIMIT = 0.08
MIN_RATE = 8  # direction reversals per second


def _turns(trace, swing=SWING):
    """A reversal requires a completed excursion on either side of the extremum."""
    extreme = trace[0]
    direction = 0
    turns = []
    index = 0
    for i, value in enumerate(trace[1:], 1):
        delta = value - extreme
        if direction and delta * direction <= -swing:
            turns.append(index)
            direction = -direction
        elif not direction and abs(delta) >= swing:
            direction = 1 if delta > 0 else -1
        elif not direction or delta * direction <= 0:
            continue
        index, extreme = i, value
    return turns


def _detrend(path, step):
    # A rolling local line (about 125 ms), including one-sided fits at both ends.
    # The endpoint weights reproduce a straight line exactly, even in short clips.
    width = min(len(path), max(5, round(0.125 / step) | 1))
    x = np.arange(width) - (width - 1) / 2
    windows = np.lib.stride_tricks.sliding_window_view(path, width, axis=0)
    ix = np.arange(len(path))
    start = np.clip(ix - width // 2, 0, len(windows) - 1)
    slope = windows @ x / (x @ x)
    baseline = windows.mean(axis=-1)[start] + slope[start] * x[ix - start, None]
    return path - baseline


def measure_motion(view, tracking, seconds, *, first=False):
    """Input: two continuous 2-D angular paths (degrees), sampled at the same instants."""
    step = float(np.median(np.diff(seconds)))
    span = float(seconds[-1] - seconds[0])

    # Suppress isolated tick spikes. Keep raw angles and time indices aligned.
    def smooth(x):
        y = x.copy()
        y[1:-1] = (x[:-2] + 2 * x[1:-1] + x[2:]) / 4
        return y

    camera = smooth(view)
    error = camera - smooth(tracking)
    residual = _detrend(error, step)
    rms = np.sqrt(np.mean(residual**2, axis=0))
    # A delayed response to a stop can reverse the *error* without a camera
    # reversal. Require each swing to have independent support in both paths.
    # A short pre-shot clip barely accommodates one cycle. Require three
    # substantial relative legs (2 turns of >= 0.16 degrees) for that phase.
    swing = 2 * RMS_LIMIT if first else SWING
    min_turns = 2 if first else 3
    counts = []
    dominance = []
    for axis in (0, 1):
        actual = _turns(camera[:, axis])
        relative = _turns(error[:, axis], swing)
        # Discount a predominantly one-way pull on the axis being tested.
        motion = camera[:, axis]
        net = abs(motion[-1] - motion[0])
        dominance.append(net / max(1e-6, np.abs(np.diff(motion)).sum()))
        # Align local maxima with maxima, and minima with minima. Each turn
        # can support one excursion only. Permit up to one sample of timing error.
        j = 0
        supported = 0
        for i in relative:
            while j < len(actual) and actual[j] < i - 1:
                j += 1
            if j < len(actual) and abs(actual[j] - i) <= 1:
                before = camera[actual[j], axis] - camera[actual[j] - 1, axis]
                if before * (error[i, axis] - error[i - 1, axis]) > 0:
                    supported += 1
                    j += 1
        counts.append(supported)
    abnormal = any(
        dominance[axis] < 0.70 and n >= min_turns and n / span >= MIN_RATE and rms[axis] >= RMS_LIMIT
        for axis, n in enumerate(counts)
    )
    return dict(
        abnormal=bool(abnormal),
        amplitude=round(float(np.linalg.norm(rms)), 4),
        reversalsPerSecond=round(max(counts) / span, 2),
    )


def _stopped(tape, actor, target, lo, hi):
    # World-space lateral velocity on either side of a stop. A moving observer
    # can cause relative angular reversals even when the target has not turned.
    k = max(1, round(0.047 / tape.step_time))
    i = np.arange(max(k, lo - k), min(hi + 1, tape.n - k))
    if not len(i):
        return False
    line = target.feet[i, :2] - actor.feet[i, :2]
    lateral = np.column_stack((line[:, 1], -line[:, 0]))
    lateral /= np.maximum(np.linalg.norm(lateral, axis=1, keepdims=True), 1)

    def speed(a, b):
        movement = target.feet[b, :2] - target.feet[a, :2]
        return np.sum(movement * lateral, axis=1) / (tape.time[b] - tape.time[a])

    before, after = speed(i - k, i), speed(i, i + k)
    observed = target.present[i - k] & target.present[i] & target.present[i + k]
    return bool((observed & (np.abs(before) >= 80) & (np.sign(before) * after <= 30)).any())


def _measure(tape, actor, sight, group, first):
    shots = group["points"]
    start = group["start"]
    end = start if first else group["end"]
    phase = dict(
        abnormal=None,
        amplitude=None,
        reversalsPerSecond=None,
        reason=None,
        changeOfDirection=False,
        start=start,
        end=end,
    )

    def skip(why):
        return {**phase, "reason": why}

    if not sight or shots[0]["ambiguous"] or not shots[0]["onTarget"]:
        return skip("首发目标不明")
    target = sight.target
    if not first:
        if group["transfer"]:
            return skip("转火")
        # A kill may be serialized one tick before the target disappears.
        # Never include the following empty shots, nor reconnect a broken track.
        active = []
        for shot in shots:
            if shot["postKill"] or not target.present[tape.index(shot["tick"])]:
                break
            if shot["ambiguous"] or shot["target"] != target.pid:
                return skip("连射目标不明")
            active.append(shot)
        if len(active) < 3:
            return skip("同目标不足三发")
        end = phase["end"] = active[-1]["tick"]
    i0, hi = tape.index(start), tape.index(end)
    lo = tape.offset(i0, -0.15) if first else i0
    phase["start"] = tape.tick(lo)
    phase["changeOfDirection"] = _stopped(tape, actor, target, lo, hi)
    if tape.step_time > 0.020 or tape.tick(i0) != start or tape.tick(hi) != end:
        return skip("采样不足")
    if first:
        # Shorten only the lead-in, never bridge a visibility gap.
        hidden = np.flatnonzero(~sight.clean[lo : hi + 1])
        if hidden.size:
            lo += int(hidden[-1]) + 1
            phase["start"] = tape.tick(min(lo, hi))
    if lo >= hi or tape.time[hi] - tape.time[lo] < (0.10 if first else 0.16):
        return skip("可见时间不足" if first else "连射时间不足")
    section = slice(lo, hi + 1)
    if not (tape.good[lo + 1 : hi + 1].all() and actor.valid[section].all() and target.valid[section].all()):
        return skip("录像缺帧")
    if not sight.clean[section].all() or not actor.alive[section].all():
        return skip("目标丢失或遮挡")
    if (actor.gun[section] != group["weapon"]).any() or np.ptp(actor.fov[section]) > 0.5:
        return skip("切枪或变焦")
    if actor.air[section].any() or actor.zoom_unknown[section].any():
        return skip("腾空或视野不明")
    if any(
        h["target"] == actor.pid and tape.tick(lo) - 0.08 / tape.interval <= h["tick"] <= end
        for h in tape.ev["hits"]
    ):
        return skip("受击干扰")
    if first and any(tape.tick(lo) - 0.16 / tape.interval <= s["tick"] < start for s in actor.shots):
        return skip("上一组开火恢复中")
    if np.max(actor.turn[lo + 1 : hi + 1]) > 240:
        return skip("快速大幅转动")

    # Always use the recorded camera, never bullet angles/impacts or an inferred
    # recoil multiplier. The local trend includes deliberate downward compensation.
    delta = target.body(section)[:, 1] - actor.eye[section]
    flat = np.hypot(delta[:, 0], delta[:, 1])
    if not np.isfinite(delta).all() or np.min(flat) < 50:
        return skip("目标方向不可靠")
    bearing = np.degrees(
        np.column_stack((np.arctan2(delta[:, 1], delta[:, 0]), -np.arctan2(delta[:, 2], flat)))
    )
    tracking = np.cumsum(angular_steps(bearing), axis=0)
    camera = np.cumsum(angular_steps(actor.angles[section].astype(float)), axis=0)
    if not np.isfinite(camera).all():
        return skip("视角数据缺失")
    phase.update(measure_motion(camera, tracking, tape.time[section], first=first))
    return phase


def analyze_group(tape, actor, sights, group):
    """Return independent phases. A single shot has no spray denominator."""
    sight = sights.get(group["points"][0]["target"])
    return dict(
        first=_measure(tape, actor, sight, group, True),
        spray=_measure(tape, actor, sight, group, False) if group["count"] > 1 else None,
    )
