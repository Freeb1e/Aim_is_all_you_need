"""A single round aligns all players on the original, non-interpolated time axis."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
import pyarrow.parquet as pq

from .config import UserError, folder, read_json
from .geometry import F32, basis, body_points, eye_position, norm
from .weapons import GUNS

COORDS = ("X", "Y", "Z", "yaw", "pitch")
PLAYER_COLUMNS = (*COORDS, "alive", "health", "place", "weapon", "duck", "scoped", "air", "fov", "flash")


def angular_steps(angles):
    raw = np.diff(angles, axis=0, prepend=angles[:1]).astype("f8")
    raw[:, 0] = (raw[:, 0] + 180) % 360 - 180
    raw[:, 0] *= np.cos(np.radians(angles[:, 1]))
    return -raw


def player_frames(table, ticks, sides):
    """Gather aligned columns once per player. Only repair incomplete tracks with pandas."""
    if table["steamid"].null_count:
        table = table.filter(table["steamid"].is_valid())
    ids = table["steamid"].to_numpy()
    recorded = table["tick"].to_numpy()
    complete = not any(table[key].null_count for key in PLAYER_COLUMNS)
    columns = {key: table[key].to_numpy() for key in PLAYER_COLUMNS} if complete else {}
    # Preserve first appearance order, including for unsigned 64-bit Steam IDs.
    for uid in table["steamid"].unique().to_pylist():
        pid = str(int(uid))
        if pid not in sides:
            continue
        rows = np.flatnonzero(ids == uid)
        if complete and np.array_equal(recorded[rows], ticks):
            frame = {key: values[rows] for key, values in columns.items()}
            if all(not np.isnan(frame[key]).any() for key in COORDS):
                yield pid, frame, np.ones(len(ticks), bool)
                continue
        group = table.take(rows).to_pandas(use_threads=False)
        group = group.set_index("tick", drop=False).reindex(ticks)
        valid = group[["tick", *COORDS]].notna().all(axis=1).to_numpy()
        if not valid.all():
            group = group.ffill().bfill().fillna(0)
        yield pid, {key: group[key].to_numpy() for key in PLAYER_COLUMNS}, valid


class Player:
    def __init__(self, rid, frame, valid, tape):
        self.pid = rid
        self.side = tape.ev["sides"][rid]
        self.valid = valid
        self.alive = frame["alive"].astype(bool, copy=False) & valid & (frame["health"] > 0)
        self.present = self.alive.copy()
        self.health = np.nan_to_num(frame["health"], nan=0).astype(np.int16)
        self.place = frame["place"].astype(object)
        self.gun = frame["weapon"].astype(object)
        self.duck = np.clip(np.asarray(frame["duck"], F32), 0, 1)
        self.feet = np.array([frame["X"], frame["Y"], frame["Z"]], dtype=F32).T
        self.angles = np.array([frame["yaw"], frame["pitch"]], dtype=F32).T
        self.scoped = frame["scoped"].astype(bool)
        self.air = np.asarray(frame["air"], bool)
        self.fov = np.asarray(frame["fov"], F32)
        self.raw_fov = self.fov.copy()
        self.shots = [s for s in tape.ev["shots"] if s["pid"] == rid]
        self.scope_shot = np.zeros(tape.n, bool)
        self.zoom_unknown = self.scoped & ((self.fov <= 0) | (self.fov >= 90))
        self.fov = np.where((self.fov > 0) & (self.fov < 145), self.fov, 90).astype(F32)
        # An automatic sniper unzoom may be serialized on the shot tick itself.
        # Keep the raw field for inspection. Only bridge one valid shot sample.
        for shot in self.shots:
            if shot["weapon"] not in {"AWP", "SSG 08"}:
                continue
            i = tape.index(shot["tick"])
            if (
                i > 0
                and tape.good[i]
                and self.scoped[i - 1]
                and not self.scoped[i]
                and self.fov[i] == 90
                and self.fov[i - 1] < 90
                and self.gun[i - 1] == shot["weapon"]
            ):
                self.scope_shot[i] = True
                self.fov[i] = self.fov[i - 1]
        # The recorded flash duration can stay constant after onset. Never extend it on every tick.
        flash = np.nan_to_num(np.asarray(frame["flash"], F32))
        began = (flash > 0) & (flash != np.r_[0, flash[:-1]])
        until = np.maximum.accumulate(np.where(began, tape.time + flash, -np.inf))
        self.flash = np.where(flash > 0, np.clip(until - tape.time, 0, None), 0).astype(F32)
        for d in tape.ev["deaths"]:
            if d["target"] != rid:
                continue
            i = tape.index(d["tick"])
            if i > 0 and self.alive[i - 1] and not self.alive[i]:
                # Demo cameras may snap to death angles before the damage event is emitted.
                self.present[i] = valid[i]
                self.angles[i] = self.angles[i - 1]
                self.feet[i] = self.feet[i - 1]
                self.duck[i] = self.duck[i - 1]
                self.gun[i] = self.gun[i - 1]
                self.fov[i] = self.fov[i - 1]
                self.scoped[i] = self.scoped[i - 1]
                self.place[i] = self.place[i - 1]
        self.eye = eye_position(self.feet, self.duck)
        self.axes = basis(self.angles[:, 0], self.angles[:, 1])
        self.forward = self.axes[0]
        self.gun_active = np.fromiter(map(GUNS.__contains__, self.gun), dtype=bool, count=tape.n)
        self.move = angular_steps(self.angles)
        self.move[~tape.good] = 0
        self.path = np.cumsum(self.move, axis=0)
        self.turn = norm(self.move) / tape.dt
        self.speed = norm(np.diff(self.feet[:, :2], axis=0, prepend=self.feet[:1, :2])) / tape.dt
        self.speed[~tape.good] = 0
        self.hits = [s for s in tape.ev["hits"] if s["pid"] == rid]
        self.deaths = [s for s in tape.ev["deaths"] if rid in (s["target"], s["pid"])]

    def body(self, i):
        return body_points(self.feet[i], self.duck[i], self.angles[i, 0])

    def axes_at(self, i):
        return tuple(v[i] for v in self.axes)


class Tape:
    def __init__(self, meta, number):
        self.meta = meta
        if number <= 0 or number > len(meta["rounds"]):
            raise UserError("回合不存在")
        self.round = meta["rounds"][number - 1]
        self.number = number
        base = folder(meta["id"])
        self.ev = read_json(base / f"{number}.json")
        table = pq.ParquetFile(base / f"{number}.parquet").read(
            columns=["tick", "time", "steamid", *PLAYER_COLUMNS], use_threads=False
        )
        self.ticks, idx = np.unique(table["tick"].to_numpy(), return_index=True)
        self.n = len(self.ticks)
        self.interval = meta["interval"]
        self.step_time = self.interval * meta["step"]
        self.time = table["time"].to_numpy()[idx].astype("f8")
        fallback = np.diff(self.ticks, prepend=self.ticks[0] - meta["step"]) * self.interval
        duration = np.diff(self.time, prepend=self.time[0] - self.step_time)
        self.good = (duration > 0) & (duration < 1.6 * self.step_time) & (fallback < 1.6 * self.step_time)
        self.good[0] = False
        self.dt = np.where(duration > 0, duration, fallback)
        self.time = np.cumsum(self.dt) - self.dt[0]
        self.players = {
            pid: Player(pid, frame, valid, self)
            for pid, frame, valid in player_frames(table, self.ticks, self.ev["sides"])
        }

    def index(self, tick):
        k = int(np.searchsorted(self.ticks, tick))
        if k >= self.n or (k and tick - self.ticks[k - 1] < self.ticks[k] - tick):
            k -= 1
        return max(0, k)

    def offset(self, i, seconds):
        return max(0, min(self.n - 1, int(np.searchsorted(self.time, self.time[i] + seconds))))

    def tick(self, i):
        return int(self.ticks[i]) if i is not None else None

    def ms(self, i, j):
        return round((self.time[i] - self.time[j]) * 1000) if i is not None and j is not None else None


@lru_cache(maxsize=2)
def load_tape(mid, number):
    return Tape(read_json(folder(mid) / "meta.json"), number)
