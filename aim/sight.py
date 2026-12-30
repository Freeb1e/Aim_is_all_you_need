"""Directional, per-body-point visibility. No inference from damage alone."""

from __future__ import annotations

import numpy as np

from .config import MESH_VERSION
from .geometry import F32, angle, dot, in_view, norm, offsets, smoke_intersects, world
from .timeline import Player, Tape

HEAD = [0, 7, 8, 9]
POINT_RADII = np.array([4.9, 10, 5, 5, 9, 5, 5, 1.4, 1.9, 1.9], F32)


class Sight:
    def __init__(self, tape: Tape, actor: Player, target: Player, wide: bool, bounds=None):
        self.wide = wide
        self.target = target
        self.pid = target.pid
        self.both = actor.present & target.present
        delta = target.eye - actor.eye
        self.distance = norm(delta)
        self.error = angle(delta, actor.forward)
        self.xy = offsets(delta, actor.axes)
        self.reverse = angle(-delta, target.forward)
        self.inside = np.zeros(tape.n, bool)
        self.count = np.zeros(tape.n, np.uint8)
        self.head = np.zeros(tape.n, bool)
        self.cover = np.zeros(tape.n, bool)
        self.cover_head = np.zeros(tape.n, bool)
        self.closest = np.full(tape.n, np.inf, F32)
        self.smoke = np.zeros(tape.n, bool)
        self.center_blocked = np.zeros(tape.n, bool)
        self.blocker = np.zeros(tape.n, bool)
        self.visible = np.zeros(tape.n, bool)
        self.mask = np.zeros(tape.n, np.uint16)
        center = delta.copy()
        center[:, 2] -= 22
        # Conservative broad phase. Distances are measured to the player, never to infinity.
        eligible = self.both & in_view(center, actor.axes, actor.fov, wide, pad=75)
        if bounds is not None:
            eligible[: bounds[0]] = False
            eligible[bounds[1] + 1 :] = False
        candidates = np.flatnonzero(eligible)
        for chunk in range(0, len(candidates), 16000):
            ii = candidates[chunk : chunk + 16000]
            self._check(tape, actor, ii, wide)
        self.visible = self.count > 0
        self.clean = self.visible & ~self.smoke & ~self.blocker & (actor.flash <= 0.05)
        self.radius = np.degrees(np.arctan2(5.0, np.maximum(self.distance, 1)))

    def _check(self, tape, actor, ii, wide):
        obj = self.target
        points = obj.body(ii)
        origins = actor.eye[ii, None, :]
        delta = points - origins
        axes = tuple(ax[ii, None, :] for ax in actor.axes)
        inside = in_view(delta, axes, actor.fov[ii, None], wide)
        self.inside[ii] = inside.any(axis=1)
        a, b = np.nonzero(inside)
        if not len(a):
            return
        passed = np.zeros_like(inside)
        passed[a, b] = world(tape.meta["map"], tape.meta.get("geometry", MESH_VERSION)).clear(origins[a, 0], points[a, b])
        self.center_blocked[ii] = inside[:, 0] & ~passed[:, 0]
        keep = np.flatnonzero(passed.any(axis=1))
        if not len(keep):
            return
        idx = ii[keep]
        passed = passed[keep]
        self.mask[idx] = (passed * (1 << np.arange(passed.shape[1]))).sum(axis=1).astype(np.uint16)
        self.count[idx] = passed.sum(axis=1)
        self.head[idx] = passed[:, HEAD].any(axis=1)
        d = delta[keep]
        forward = actor.forward[idx, None, :]
        depth = dot(d, forward)
        radial = norm(np.cross(d, forward))
        err = np.degrees(np.arctan2(np.maximum(0, radial - POINT_RADII), depth))
        self.closest[idx] = np.min(np.where(passed, err, np.inf), axis=1)
        cover = passed & (depth > 0) & (radial < POINT_RADII)
        self.cover[idx] = cover.any(axis=1)
        self.cover_head[idx] = cover[:, HEAD].any(axis=1)
        self.smoke[idx] = smoke_intersects(
            actor.eye[idx], points[keep, 1], tape.ticks[idx], tape.ev["smokes"]
        )
        # Potential player in the central line of sight. A proxy overlap flags uncertainty;
        # a shoulder may still be visible, so the geometric observation is preserved.
        segment = d[:, 1]
        length2 = np.maximum(dot(segment, segment), 1)
        for other in tape.players.values():
            if other.pid in (actor.pid, self.pid):
                continue
            rel = other.eye[idx] - actor.eye[idx]
            rel[:, 2] -= 17
            k = dot(segment, rel) / length2
            off = rel - segment * k[:, None]
            self.blocker[idx] |= (
                other.present[idx]
                & (k > 0.02)
                & (k < 0.98)
                & (norm(off[:, :2]) < 11)
                & (np.abs(off[:, 2]) < 22)
            )


def get_sights(tape: Tape, who: Player, wide: bool):
    return {
        p.pid: Sight(tape, who, p, wide)
        for p in tape.players.values()
        if p.side != who.side and p.present.any()
    }
