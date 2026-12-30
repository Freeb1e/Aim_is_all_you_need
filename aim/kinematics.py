"""Optional diagnostics. Visibility remains referenced to the actor's sampled eye."""

from __future__ import annotations

import numpy as np

from .config import MESH_VERSION
from .events import first
from .geometry import angle, basis, dot, norm, normalize, world
from .sight import POINT_RADII


def motion_split(actor, sight, start, stop):
    """Two counterfactuals over exactly the same visible interval.

    The order-averaged contributions to closing the head error sum to the
    observed improvement, even when the target crosses the center line.
    """
    target = sight.target
    points = target.body(np.arange(start, stop + 1)) - actor.eye[start : stop + 1, None]
    f0, f1 = actor.forward[start], actor.forward[stop]
    d0, d1 = points[0, 0], points[-1, 0]
    e0, e1 = float(angle(d0, f0)), float(angle(d1, f1))
    locked = float(angle(d1, f0))
    fixed = float(angle(d0, f1))
    rotation = 0.5 * ((e0 - fixed) + (locked - e1))
    visible = (sight.mask[start : stop + 1, None] & (1 << np.arange(10))) > 0
    overlap = (dot(points, f0) > 0) & (norm(np.cross(points, f0)) < POINT_RADII)
    entered = first(((visible & overlap).any(axis=1) & sight.clean[start : stop + 1]), 0, stop - start)
    return {
        "rotation": round(rotation, 3),
        "translation": round(e0 - e1 - rotation, 3),
        "withoutTurn": round(locked, 3),
        "withoutMove": round(fixed, 3),
        "passive": None if entered is None else start + entered,
    }


def angular_velocity(tape, actor, target, begin, end):
    """Relative motion in a fixed world bearing. Ignore gaps and wrap yaw at +/-180."""
    if begin is None or end is None or end <= begin or not tape.good[begin + 1 : end + 1].all():
        return None
    delta = target.eye[begin : end + 1] - actor.eye[begin : end + 1]
    if not np.all(norm(delta[:, :2]) > 10):
        return None
    az = np.unwrap(np.arctan2(delta[:, 1], delta[:, 0]))
    return round(float(np.degrees(az[0] - az[-1]) / (tape.time[end] - tape.time[begin])), 2)


def edge_allowance(actor, target, i, map_name=None, version=MESH_VERSION):
    """Find a consistent vertical foreground silhouette near the emerging target.

    Cast at three heights. Require one boundary on the same side at all three
    heights, sufficiently near the target and strictly nearer than the target.
    A staircase, a lintel or an open lane should normally yield no result.
    """
    eye = actor.eye[i]
    delta = target.eye[i] - eye
    depth = float(norm(delta[:2]))
    if depth < 100 or abs(float(actor.angles[i, 1])) > 38:
        return None
    f, right, up = basis(float(actor.angles[i, 0]), 0)
    x = np.degrees(np.arctan2(dot(delta, right), dot(delta, f)))
    if abs(x) > 22:
        return None
    span = float(np.clip(np.degrees(np.arctan2(30, depth)), 1.4, 8.0))
    xs = x + np.linspace(-span, span, num=97)
    theta = np.radians(xs[:, None])
    planar = (np.cos(theta) * f + np.sin(theta) * right) * depth
    grid = planar[None, :, :] + (delta[2] - np.array([1, 9, 17]))[:, None, None] * up
    scene = world() if map_name is None else world(map_name, version)
    dist = scene.distance(eye, normalize(grid))
    blocked = dist < norm(grid) - min(16, depth * 0.08)
    edges, signs, depths = [], [], []
    for row, lengths in zip(blocked, dist, strict=True):
        changes = np.flatnonzero(row[1:] != row[:-1])
        if len(changes) != 1:
            return None
        k = int(changes[0])
        if k < 3 or k > 92:
            return None
        edges.append((xs[k] + xs[k + 1]) / 2)
        signs.append(1 if row[k] else -1)
        depths.append(lengths[k if row[k] else k + 1])
    if len(set(signs)) != 1 or np.ptp(edges) > max(0.16, 0.12 * span):
        return None
    edge = float(np.median(edges))
    if abs(edge - x) > float(np.degrees(np.arctan2(23, depth)) + 0.18):
        return None
    # Positive reserve extends into the open lane. Negative means crosshair on cover.
    return {
        "angle": round(edge, 3),
        "margin": round(-signs[0] * edge, 3),
        "open": "right" if signs[0] > 0 else "left",
        "depth": round(float(np.median(depths)), 1),
        "resolution": round(span / 48, 3),
    }


def tracking_quality(tape, actor, sight, indices):
    """Measure follow error after acquisition, on contiguous visible intervals only."""
    if len(indices) < max(5, round(0.18 / tape.step_time)):
        return None
    keep = indices[1:][(np.diff(indices) == 1) & tape.good[indices[1:]]]
    if len(keep) < 5:
        return None
    error = sight.xy
    residual_motion = (error[keep] - error[keep - 1]) / tape.dt[keep, None]
    own = actor.move[keep] / tape.dt[keep, None]
    target_motion = residual_motion + own
    base = norm(target_motion)
    useful = base > 3
    return {
        "seconds": round(float(tape.dt[keep].sum()), 3),
        "error90": round(float(np.percentile(sight.error[indices], 90)), 2),
        "slip": round(float(np.median(norm(residual_motion))), 2),
        "gain": round(float(np.median(dot(own[useful], target_motion[useful]) / base[useful] ** 2)), 2)
        if useful.sum() >= 6
        else None,
        "coverage": round(float(np.mean(sight.cover[indices])), 3),
        "headCoverage": round(float(np.mean(sight.cover_head[indices])), 3),
    }
