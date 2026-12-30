"""Replay payloads with fixed sample indices, time stamps and independent event rays."""

from __future__ import annotations

import numpy as np

from .config import UserError
from .geometry import F32, PROBES, direction, norm, normalize, world
from .plan_view import sight_fan
from .sight import Sight
from .timeline import load_tape


def chase_offset(eyes, targets, visible, scene):
    """Choose one camera offset for the clip so a shoulder swap never causes a jump.

    Test lines from the third-person section plane to the two bodies. This is
    independent of the actual visibility calculation, which uses the player eye.
    """
    indices = np.flatnonzero(visible)
    if not len(indices):
        return [102, 47]
    idx = indices[:: max(1, len(indices) // 28)]
    e, h = eyes[idx], targets[idx]
    forward = (h - e) * [1, 1, 0]
    distance = norm(forward)
    forward = normalize(forward)
    up = np.array([0, 0, 1])
    right = np.cross(forward, up)
    shoulders = np.array([102, -102, 73, -73, 46, -46, 22, -22, 4])
    heights = np.array([47, 47, 43, 43, 38, 38, 30, 30, 24])
    offset = shoulders[:, None, None] * right + heights[:, None, None] * up
    cam = e - forward * 146 + offset

    # The third-person material discards walls behind the shooter's back.
    def section(dst):
        t = 136 / (distance + 146)
        return cam + (dst - cam) * t[None, :, None]

    chest = h - 16 * up
    head_los = scene.clear(section(h), h)
    torso_los = scene.clear(section(chest), chest)
    own_los = scene.clear(e, e + offset * (10 / 146))
    score = (head_los * 0.52 + torso_los * 0.32 + own_los * 0.16).mean(axis=1)
    index = int(np.argmax(score - np.arange(len(score)) * 0.03))
    return [int(shoulders[index]), int(heights[index])]


def clip(mid, pid, aspect, number, start, end, target=None):
    tape = load_tape(mid, number)
    if tape.meta["map"] != "de_mirage":
        raise UserError("该地图已支持选手统计与风格对比，暂不提供三维回放")
    scene = world(tape.meta["map"], tape.meta["geometry"])
    if pid not in tape.players:
        raise UserError("该玩家不在本回合")
    if end < start:
        raise UserError("结束时间早于开始时间")
    a, b = tape.index(start), tape.index(end)
    if b - a > 4096:
        raise UserError("单个片段过长，请缩短选择区间")
    actor = tape.players[pid]
    other = tape.players.get(target)
    if target and (not other or other.side == actor.side):
        raise UserError("请选择本回合有效的对手")
    focus = slice(a, b + 1)
    tick0, tick1 = tape.tick(a), tape.tick(b)
    ticks = tape.ticks[focus]
    players = []
    for who in tape.players.values():
        if not who.present[focus].any() and who.pid not in (pid, target):
            continue
        pos = np.column_stack(
            (
                who.feet[focus],
                who.angles[focus],
                who.duck[focus],
                who.health[focus],
                who.fov[focus],
                who.speed[focus],
                who.present[focus],
                who.flash[focus],
                who.air[focus],
                who.scoped[focus] | who.scope_shot[focus],
                who.raw_fov[focus],
                who.scope_shot[focus],
            )
        )
        players.append(
            dict(
                pid=who.pid,
                side=who.side,
                frames=np.ascontiguousarray(np.round(pos.astype(F32), 4)),
                guns=who.gun[focus].tolist(),
                places=who.place[focus].tolist(),
            )
        )

    def sj(k):
        return [e for e in tape.ev[k] if tick0 <= e["tick"] <= tick1]

    shots = []
    event_shots = sj("shots")
    rays = [s for s in event_shots if s["origin"] and s["angles"]]
    rayhit = {}
    if rays:
        origins = np.asarray([s["origin"] for s in rays], F32)
        dirs = direction(*np.asarray([s["angles"] for s in rays], F32).T)
        distances = scene.distance(origins, dirs)
        rayhit = {s["id"]: d if d < 12000 else None for s, d in zip(rays, distances, strict=True)}
    for s in event_shots:
        shots.append({**s, "wall": rayhit.get(s["id"])})
    wall = scene.distance(actor.eye[focus], actor.forward[focus])
    wall = np.where(wall < 12000, wall, -1)
    target_data = alt_view = None
    offsets = [[102, 47], [102, 47]]
    if other:
        s = Sight(tape, actor, other, aspect == "16:9", bounds=(a, b + 1))
        alt = Sight(tape, actor, other, aspect != "16:9", bounds=(a, b + 1))
        alt_view = np.column_stack(
            (alt.count[focus], alt.head[focus], alt.inside[focus], alt.mask[focus])
        ).astype("u2")
        offsets = [
            chase_offset(actor.eye[focus], other.eye[focus], s.visible[focus], scene),
            chase_offset(other.eye[focus], actor.eye[focus], s.visible[focus], scene),
        ]
        delta = other.eye[focus] - actor.eye[focus]
        length = norm(delta)
        headwall = scene.distance(actor.eye[focus], delta / np.maximum(length[:, None], 0.0001))
        target_data = (
            np.column_stack(
                (
                    s.xy[focus],
                    s.error[focus],
                    s.distance[focus],
                    s.count[focus],
                    s.head[focus],
                    s.cover[focus],
                    s.cover_head[focus],
                    s.smoke[focus],
                    s.inside[focus],
                    s.blocker[focus],
                    s.mask[focus],
                    np.minimum(headwall, length),
                    s.reverse[focus],
                    s.clean[focus],
                )
            )
            .astype(F32)
            .round(4)
        )
    return {
        "mid": mid,
        "pid": pid,
        "target": other.pid if other else None,
        "aspect": aspect,
        "round": number,
        "ticks": ticks.tolist(),
        "times": np.round(tape.time[focus] * 1000, 2),
        "players": players,
        "good": tape.good[focus].tolist(),
        "wall": np.round(wall, 2),
        "fan": sight_fan(actor.eye[focus], actor.angles[focus, 0], scene),
        "targetData": target_data,
        "probes": PROBES,
        "altView": alt_view,
        "camera": offsets,
        "shots": shots,
        "hits": sj("hits"),
        "deaths": sj("deaths"),
        "smokes": [s for s in tape.ev["smokes"] if s["start"] <= tick1 and s["end"] >= tick0],
        "flash": sj("flash"),
        "interval": tape.interval,
    }
