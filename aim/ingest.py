"""Parse once. Store bounded active rounds in Parquet for random access."""

from __future__ import annotations

import hashlib
import math
import time
import uuid
from collections import Counter, defaultdict
from importlib.metadata import version
from pathlib import Path

import numpy as np
import pandas as pd
from demoparser2 import DemoParser

from . import storage
from .config import (
    ANALYSIS_MESH_VERSION,
    ANALYSIS_PATCHES,
    MESH_PATCH,
    MESH_VERSION,
    SCHEMA,
    UserError,
    folder,
    mesh_path,
    read_json,
    write_json,
)
from .pipeline import prepare_rounds
from .weapons import WEAPONS, compatible, weapon

SCOREBOARD_EVENTS = ["player_death", "player_hurt", "bomb_planted", "bomb_defused", "bomb_exploded"]
EVENT_NAMES = [
    "round_start",
    "round_freeze_end",
    "round_end",
    "begin_new_match",
    "round_announce_match_start",
    "weapon_fire",
    "fire_bullets",
    "bullet_impact",
    "smokegrenade_detonate",
    "smokegrenade_expired",
    "flashbang_detonate",
    *SCOREBOARD_EVENTS,
]
CAMERA_FOV = "CCSPlayerPawn.CCSPlayer_CameraServices.m_iFOV"
CORE = ["X", "Y", "Z", "yaw", "pitch", "is_alive", "team_num", "health", "game_time"]
OPTIONAL = {
    "duck_amount": 0.0,
    "is_scoped": False,
    "active_weapon_name": "",
    "last_place_name": "",
    "is_airborne": False,
    "flash_duration": 0.0,
    "shots_fired": 0,
    CAMERA_FOV: 0,
    "total_rounds_played": 0,
    "team_clan_name": "",
    "is_warmup_period": False,
    "is_freeze_period": False,
}
RENAME = {
    "team_clan_name": "clan",
    "team_num": "side",
    CAMERA_FOV: "fov",
    "active_weapon_name": "weapon",
    "duck_amount": "duck",
    "last_place_name": "place",
    "is_airborne": "air",
    "is_scoped": "scoped",
    "flash_duration": "flash",
    "is_alive": "alive",
    "game_time": "time",
    "total_rounds_played": "total",
}
SCALAR_COLUMNS = [
    "tick",
    "steamid",
    "time",
    "X",
    "Y",
    "Z",
    "yaw",
    "pitch",
    "side",
    "health",
    "alive",
    "duck",
    "air",
    "scoped",
    "fov",
    "flash",
    "shots_fired",
    "weapon",
    "place",
]


def number(v, default=None):
    if v is None:
        return default
    try:
        return v if math.isfinite(v) else default
    except TypeError:
        return default


def text(v, default=""):
    return str(v).strip() if v is not None and pd.notna(v) else default


def vector(row, keys):
    coords = [number(row.get(k)) for k in keys]
    return None if None in coords else coords


def mode(seq, default=""):
    top = Counter(x for x in seq if x).most_common(1)
    return top[0][0] if top else default


def frequent_name(series, default=""):
    """Count codes instead of converting every repeated Arrow string to Python."""
    codes, labels = series.factorize(sort=False)
    # -1 denotes null. First-seen codes preserve Counter's tie break.
    counts = np.bincount(codes + 1, minlength=len(labels) + 1)[1:]
    if not counts.size:
        return default
    if "" in labels:
        counts[labels.get_loc("")] = 0
    best = counts.argmax()
    return labels[best] if counts[best] else default


def sample_interval(df):
    counts = df.steamid.value_counts()
    if counts.empty:
        raise UserError("录像缺少可识别的 Steam ID")
    one = df.loc[df.steamid == counts.index[0], ["time", "tick"]]
    delta = np.diff(one.time.to_numpy(dtype="float64"))
    dtick = np.diff(one.tick.to_numpy())
    valid = (delta > 0) & (delta < 0.2) & (dtick > 0)
    if not valid.any():
        raise UserError("无法从游戏时间确定采样间隔")
    interval = float(np.median(delta[valid] / dtick[valid]))
    if not 0.001 <= interval <= 0.1:
        raise UserError("录像采样间隔异常")
    return interval, int(np.median(dtick[valid]))


def collect_ticks(parser, missing):
    try:
        df = parser.parse_ticks(CORE + list(OPTIONAL))
    except Exception:
        # Some server builds omit a camera service or per-player properties.
        # Retry with successively smaller sets only when the previous call failed.
        for columns in (
            [k for k in OPTIONAL if k != CAMERA_FOV],
            ["active_weapon_name", "duck_amount", "last_place_name"],
            ["active_weapon_name"],
            [],
        ):
            try:
                df = parser.parse_ticks(CORE + columns)
                break
            except Exception as exc:
                if not columns:
                    raise UserError("无法读取核心玩家位置、视角和游戏时间") from exc
    if not len(df) or not set(CORE + ["tick", "steamid", "name"]) <= set(df.columns):
        raise UserError("缺少必要的玩家视角或时间数据，无法分析")
    for col, default in OPTIONAL.items():
        if col not in df or df[col].isna().all():
            missing.append(col)
            df[col] = default
        elif df[col].hasnans:
            df[col] = df[col].fillna(default)
    df = df.rename(columns=RENAME)
    if not df.tick.is_monotonic_increasing:
        df = df.sort_values("tick", kind="stable")
    return df


def winner_side(raw):
    side = text(raw).upper().replace("-", "").replace(" ", "")
    if side in {"CT", "3", "3.0", "COUNTERTERRORIST", "COUNTERTERRORISTS"}:
        return "CT"
    if side in {"T", "2", "2.0", "TERRORIST", "TERRORISTS"}:
        return "T"
    return ""


def find_rounds(events, df):
    """Pair live starts and ends. Discard restart/practice/knife prefixes."""
    starts = [int(e["tick"]) for e in events.get("round_freeze_end", [])]
    ends = [dict(e, winner=winner_side(e.get("winner"))) for e in events.get("round_end", [])]
    announcements = [int(e["tick"]) for e in events.get("round_announce_match_start", [])]
    restarts = [int(e["tick"]) for e in events.get("begin_new_match", [])]
    cut = max(announcements or restarts or [0])
    if not starts:
        starts = [int(e["tick"]) for e in events.get("round_start", [])]
    starts = sorted({s for s in starts if s >= cut - 1})
    if not starts and not df.empty:
        first = max(int(df.tick.iloc[0]), cut)
        # Without explicit round starts, prefer freeze-to-live edges. If even
        # these are missing, don't silently collapse all rounds into one.
        track = df.drop_duplicates("tick", keep="last")
        live = ~track.is_freeze_period & ~track.is_warmup_period & (track.tick >= first)
        starts = track.loc[live & ~live.shift(1, fill_value=False), "tick"].astype(int).tolist()
        finals = [int(e["tick"]) for e in ends if e["tick"] >= first]
        if len(starts) <= 1 and len(finals) > 1:
            starts = [starts[0] if starts else first] + [end + 1 for end in finals[:-1]]
    output = []
    ticks = df.tick.to_numpy()
    for i, start in enumerate(starts):
        limit = starts[i + 1] if i + 1 < len(starts) else int(ticks[-1]) + 1
        end_event = next((e for e in ends if start < e["tick"] < limit), {})
        end = int(end_event.get("tick", limit - 1))
        lo, hi = int(ticks.searchsorted(start)), int(ticks.searchsorted(end, side="right"))
        part = df.iloc[lo:hi]
        if not len(part) or part.is_warmup_period.mean() > 0.8:
            continue
        if not end_event and (end - start < 128 or (i < len(starts) - 1 and ends)):
            continue
        if not events.get("round_freeze_end"):
            live = part[~part.is_freeze_period & ~part.is_warmup_period]
            if not len(live):
                continue
            start = int(live.tick.iloc[0])
        output.append(
            dict(
                number=len(output) + 1,
                start=start,
                end=end,
                winner=text(end_event.get("winner")),
                reason=text(end_event.get("reason")),
            )
        )
    if not output:
        raise UserError("找不到可分析的正式回合，请使用完整的竞技模式录像")
    return output


def split_events(events, r):
    return {k: [e for e in series if r["start"] <= e["tick"] <= r["end"]] for k, series in events.items()}


def event_stream(raw, r, interval, sides):
    events = split_events(raw, r)
    deaths, hits, shots, smokes = [], [], [], []
    for e in events.get("player_death", []):
        deaths.append(
            {
                "tick": e["tick"],
                "pid": text(e.get("attacker_steamid")),
                "target": text(e.get("user_steamid")),
                "weapon": weapon(e.get("weapon")) or text(e.get("weapon")),
                "head": bool(e.get("headshot", False)),
                "smoke": bool(e.get("thrusmoke", False)),
                "pen": int(number(e.get("penetrated"), 0)),
                "blind": bool(e.get("attackerblind", False)),
                "index": e["index"],
            }
        )
    for e in events.get("player_hurt", []):
        w = weapon(e.get("weapon"))
        if not w:
            continue
        hits.append(
            {
                "tick": e["tick"],
                "pid": text(e.get("attacker_steamid")),
                "target": text(e.get("user_steamid")),
                "part": text(e.get("hitgroup"), "unknown"),
                "damage": int(number(e.get("dmg_health"), 0)),
                "hp": number(e.get("health")),
                "weapon": w,
                "index": e["index"],
            }
        )

    generic = defaultdict(list)
    for e in events.get("weapon_fire", []):
        w = weapon(e.get("weapon"))
        if w:
            generic[(e["tick"], text(e.get("user_steamid")))].append((w, e["index"]))
    for e in events.get("fire_bullets", []):
        pid = text(e.get("user_steamid"))
        generic_row = generic[(e["tick"], pid)]
        fallback, wi = generic_row.pop(0) if generic_row else (None, None)
        w = WEAPONS.get(number(e.get("item_def_index")), (None, fallback))[1]
        if not w or pid not in sides:
            continue
        shots.append(
            {
                "tick": e["tick"],
                "pid": pid,
                "weapon": w,
                "origin": vector(e, ["origin_x", "origin_y", "origin_z"]),
                "angles": vector(e, ["angles_y", "angles_x"]),
                "spread": number(e.get("spread")),
                "recoil": number(e.get("recoil_index")),
                "inaccuracy": number(e.get("inaccuracy")),
                "ammo": number(e.get("num_bullets_remaining")),
                "index": e["index"],
                "weaponIndex": wi,
            }
        )
    for (tick, pid), items in generic.items():
        if pid in sides:
            for w, wi in items:
                shots.append(
                    dict(
                        tick=tick,
                        pid=pid,
                        weapon=w,
                        origin=None,
                        angles=None,
                        spread=None,
                        recoil=None,
                        inaccuracy=None,
                        ammo=None,
                        index=None,
                        weaponIndex=wi,
                    )
                )

    impacts = defaultdict(list)
    for e in events.get("bullet_impact", []):
        pos = vector(e, ["x", "y", "z"])
        if pos is not None:
            impacts[(e["tick"], text(e.get("user_steamid")))].append(pos)
    shots.sort(key=lambda e: e["tick"])
    by_tick = defaultdict(list)
    for i, shot in enumerate(shots):
        key = (shot["tick"], shot["pid"])
        shot.update(id=f"{r['number']}-{i}", hits=[], impacts=[])
        by_tick[key].append(shot)
    for key, group in by_tick.items():
        if len(group) == 1:
            group[0]["impacts"] = impacts[key]
    for hit in hits:
        for dt in (0, 1, -1):
            candidates = [
                s
                for s in by_tick.get((hit["tick"] - dt, hit["pid"]), [])
                if compatible(s["weapon"], hit["weapon"])
            ]
            if len(candidates) == 1:
                shot = candidates[0]
                hit["shot"] = shot["id"]
                shot["hits"].append(hit)
                break
            if candidates:
                break
    for e in events.get("smokegrenade_detonate", []):
        pos = vector(e, ["x", "y", "z"])
        end = next(
            (
                x["tick"]
                for x in events.get("smokegrenade_expired", [])
                if x["tick"] > e["tick"] and x.get("entityid") == e.get("entityid")
            ),
            None,
        )
        if pos:
            smokes.append({"start": e["tick"], "end": end or round(e["tick"] + 22 / interval), "pos": pos})
    return dict(
        shots=shots,
        hits=hits,
        deaths=deaths,
        smokes=smokes,
        flash=[
            {"tick": e["tick"], "pos": vector(e, ["x", "y", "z"])}
            for e in events.get("flashbang_detonate", [])
        ],
        plants=[e["tick"] for e in events.get("bomb_planted", [])],
    )


def read_events(parser, names=EVENT_NAMES):
    try:
        frames = dict(parser.parse_events(names))
    except Exception:
        frames = {}
        for name in names:
            try:
                frames[name] = parser.parse_event(name)
            except Exception:
                continue
    raw = {}
    for key in names:
        rows = frames[key].to_dict(orient="records") if key in frames and len(frames[key]) else []
        raw[key] = sorted((dict(e, index=i) for i, e in enumerate(rows)), key=lambda e: e["tick"])
    return raw


def add_scoreboard_round(stats, raw, r, sides):
    events = split_events(raw, r)
    for event in events["player_death"]:
        assister = text(event.get("assister_steamid"))
        target = text(event.get("user_steamid"))
        if (
            assister in sides
            and target in sides
            and sides[assister] != sides[target]
            and assister != text(event.get("attacker_steamid"))
        ):
            stats[assister]["assists"] += 1

    damage = Counter()
    health = {}
    for event in events["player_hurt"]:
        target = text(event.get("user_steamid"))
        if target not in sides:
            continue
        before = health.get(target, 100)
        effective = max(0, min(before, int(number(event.get("dmg_health"), 0))))
        health[target] = max(0, int(number(event.get("health"), before - effective)))
        attacker = text(event.get("attacker_steamid"))
        if (
            attacker in sides
            and sides[attacker] != sides[target]
            and event.get("weapon") not in {"c4", "planted_c4"}
        ):
            damage[attacker] += effective
            stats[attacker]["damage"] += effective

    winning_side = {"T": 2, "CT": 3}.get(r["winner"])
    if winning_side is None:
        for pid in sides:
            stats[pid]["rwsMissing"] += 1
        return
    winners = [pid for pid, side in sides.items() if side == winning_side]
    if not winners:
        return

    objective_events = None
    if r["reason"] in {"bomb_exploded", "target_bombed"}:
        objective_events = events["bomb_planted"] + events["bomb_exploded"]
    elif r["reason"] == "bomb_defused":
        objective_events = events["bomb_defused"]
    pool = 100
    if objective_events is not None:
        actor = next(
            (
                pid
                for event in reversed(objective_events)
                if (pid := text(event.get("user_steamid"))) in winners
            ),
            None,
        )
        if actor is None:
            for pid in winners:
                stats[pid]["rwsMissing"] += 1
            return
        stats[actor]["rwsTotal"] += 30
        pool = 70

    total_damage = sum(damage[pid] for pid in winners)
    for pid in winners:
        # With no winning-team damage, split the remaining points evenly.
        stats[pid]["rwsTotal"] += pool * damage[pid] / total_damage if total_damage else pool / len(winners)


def with_scoreboard(players, stats, raw):
    assists_available = bool(raw["player_death"]) and all(
        "assister_steamid" in e for e in raw["player_death"]
    )
    damage_available = bool(raw["player_hurt"]) and all("dmg_health" in e for e in raw["player_hurt"])
    for player in players:
        line = stats[player["id"]]
        player.update(
            assists=line["assists"] if assists_available else None,
            damage=line["damage"] if damage_available else None,
            rwsTotal=line["rwsTotal"] if damage_available and not line["rwsMissing"] else None,
        )


def refresh_scoreboard(path, mid, progress):
    dest = folder(mid)
    meta_path = dest / "meta.json"
    meta = read_json(meta_path)
    if all("rwsTotal" in player for player in meta["players"]):
        return
    progress(0.1, "为已有比赛补算战绩")
    raw = read_events(DemoParser(str(path)), SCOREBOARD_EVENTS)
    stats = defaultdict(Counter)
    for r in meta["rounds"]:
        sides = read_json(dest / f"{r['number']}.json")["sides"]
        add_scoreboard_round(stats, raw, r, sides)
    with_scoreboard(meta["players"], stats, raw)
    write_json(meta_path, meta)


def recording_signature(path, stat):
    with path.open("rb") as stream:
        signature = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
    check_unchanged(path, stat)
    return signature


def check_unchanged(path, before):
    after = path.stat()
    if (before.st_size, before.st_mtime_ns, before.st_ino) != (
        after.st_size,
        after.st_mtime_ns,
        after.st_ino,
    ):
        raise UserError("解析时录像发生变化，请等待下载或复制完成后重新导入")


def legacy_match(size, map_name, rounds, events, df):
    # Uploaded originals were not retained. Require independent match evidence
    # before associating a fingerprint with a pre-upgrade report or its annotations.
    def timeline(items):
        return [(r["start"], r["end"], r["winner"]) for r in items]

    for old in storage.legacy_candidates(size):
        if old.get("map") != map_name or old.get("size") != size or not old.get("rounds"):
            continue
        if timeline(old["rounds"]) != timeline(rounds):
            continue
        counts = old.get("rawCounts", {})
        if any(
            counts.get(key) != len(events.get(key, []))
            for key in ("weapon_fire", "player_death", "player_hurt")
        ):
            continue
        ticks = df.tick.to_numpy()
        roster = set()
        for r in rounds:
            lo, hi = ticks.searchsorted(r["start"]), ticks.searchsorted(r["end"], side="right")
            frame = df.iloc[lo:hi]
            ids = frame.loc[frame.side.isin([2, 3]), "steamid"].dropna().unique()
            roster.update(str(int(pid)) for pid in ids if pid)
        if roster == {p["id"] for p in old["players"]}:
            return old["id"]
    return None


def ingest(
    path: Path,
    *,
    filename=None,
    modified=None,
    source="auto",
    force=False,
    progress=lambda fraction, message: None,
    mid=None,
):
    storage.initialize()
    t0 = time.perf_counter()
    filename = filename or path.name
    stat = path.stat()
    if not filename.lower().endswith(".dem"):
        raise UserError("请选择解压后的 .dem 录像")
    with path.open("rb") as f:
        if f.read(8) != b"PBDEMS2\0" or stat.st_size < 1024:
            raise UserError("文件头无效或文件过短，需要 CS2 的 Source 2 录像")
    modified = int(modified if modified is not None else stat.st_mtime_ns // 1_000_000)
    progress(0.02, "检查录像内容是否重复")
    sig = recording_signature(path, stat)
    cached = None if force else storage.existing(sig)
    if not force and not cached:
        # Early scoreboard caches lack the event totals needed by legacy_match.
        prior = storage.existing(storage.signature(filename, stat.st_size, modified))
        if prior and "rawCounts" not in storage.metadata(prior):
            cached = prior
    if cached:
        refresh_scoreboard(path, cached, progress)
        check_unchanged(path, stat)
        storage.remember_content(cached, sig)
        progress(1, "已复用本地缓存")
        return storage.metadata(cached)
    mid = mid or uuid.uuid4().hex[:16]
    dest = folder(mid)
    progress(0.06, "读取录像头与比赛事件")
    parser = DemoParser(str(path))
    header = parser.parse_header()
    map_name = text(header.get("map_name")).replace("\\", "/").rsplit("/", 1)[-1].removesuffix(".vpk")
    patch = text(header.get("patch_version"))
    # Preserve the original Mirage calibration for its reference recordings.
    legacy = map_name == "de_mirage" and patch not in ANALYSIS_PATCHES
    geometry_version = MESH_VERSION if legacy else ANALYSIS_MESH_VERSION
    if not mesh_path(map_name, geometry_version).is_file():
        raise UserError(f"缺少 {map_name} 静态遮挡数据，请运行 setup.cmd 准备地图")
    raw = read_events(parser)
    scoreboard_events = {name: raw[name] for name in SCOREBOARD_EVENTS}
    progress(0.22, "提取每个 tick 的位置与视角")
    missing = []
    df = collect_ticks(parser, missing)
    progress(0.52, "排除热身与重开，整理正式回合")
    interval, step = sample_interval(df)
    rounds = find_rounds(raw, df)
    if not force:
        previous = legacy_match(stat.st_size, map_name, rounds, raw, df)
        if previous:
            refresh_scoreboard(path, previous, progress)
            check_unchanged(path, stat)
            storage.remember_content(previous, sig)
            progress(1, "已识别旧版比赛库中的同一场录像")
            return storage.metadata(previous)
    dest.mkdir(parents=True, exist_ok=False)
    ticks = df.tick.to_numpy()
    clans, names, squads = {}, {}, {}
    stats = defaultdict(Counter)
    score = [0, 0]
    duration = 0

    def prepare(r):
        lo, hi = ticks.searchsorted(r["start"]), ticks.searchsorted(r["end"], side="right")
        part = df.iloc[lo:hi]
        valid = part[part.side.isin([2, 3]) & part.steamid.notna() & (part.steamid != 0)].drop_duplicates(
            ["tick", "steamid"], keep="last"
        )
        if valid.empty:
            raise UserError("没有可识别的参赛玩家，无法分析该录像")
        sides = {}
        roster = {}
        for uid, group in valid.groupby("steamid", sort=False)[["side", "name", "clan"]]:
            pid = str(int(uid))
            sides[pid] = int(group.side.mode().iloc[0])
            roster[pid] = frequent_name(group["name"]), frequent_name(group.clan)
        return r, valid[SCALAR_COLUMNS], sides, roster

    # Only the consumer updates cumulative stats, names and squad assignments.
    for ri, (r, frame, sides, roster) in enumerate(prepare_rounds(prepare, rounds)):
        progress(0.57 + 0.40 * ri / len(rounds), f"写入回合 {r['number']} / {len(rounds)}")
        for pid, (name, team) in roster.items():
            names[pid] = name or names.get(pid, pid)
            if team:
                clans[pid] = team
        # Keep one squad id across the half-time swap and overtime.
        t_votes = [squads[p] for p in sides if p in squads and sides[p] == 2]
        ct_votes = [squads[p] for p in sides if p in squads and sides[p] == 3]
        ct = Counter(ct_votes + [1 - v for v in t_votes]).most_common(1)
        ct = ct[0][0] if ct else 0
        for pid, side in sides.items():
            squads.setdefault(pid, ct if side == 3 else 1 - ct)
            stats[pid]["rounds"] += 1
        if r["winner"]:
            score[ct if r["winner"] == "CT" else 1 - ct] += 1
        r.update(ctSquad=ct, score=score.copy(), duration=round((r["end"] - r["start"]) * interval, 3))
        duration += r["duration"]
        ev = event_stream(raw, r, interval, sides)
        for d in ev["deaths"]:
            if d["target"] in sides:
                stats[d["target"]]["deaths"] += 1
                if d["pid"] in sides and sides[d["pid"]] != sides[d["target"]]:
                    stats[d["pid"]]["kills"] += 1
                    stats[d["pid"]]["heads"] += int(d["head"])
        for s in ev["shots"]:
            stats[s["pid"]]["shots"] += 1
        for h in ev["hits"]:
            if h["pid"] in sides and h["target"] in sides and sides[h["pid"]] != sides[h["target"]]:
                stats[h["pid"]]["gunDamage"] += h["damage"]
        add_scoreboard_round(stats, scoreboard_events, r, sides)
        write_json(dest / f"{r['number']}.json", dict(**ev, sides=sides))
        frame.to_parquet(dest / f"{r['number']}.parquet", index=False, compression="zstd")
    teams = [mode([clans.get(p) for p in squads if squads[p] == s], f"Team {chr(65 + s)}") for s in (0, 1)]
    players = sorted(
        [
            dict(
                id=k,
                name=str(names[k]),
                squad=v,
                **{s: stats[k][s] for s in ("rounds", "kills", "deaths", "heads", "shots", "gunDamage")},
            )
            for k, v in squads.items()
        ],
        key=lambda p: (p["squad"], -p["kills"], p["name"]),
    )
    if not players:
        raise UserError("未找到可用的玩家数据")
    with_scoreboard(players, stats, scoreboard_events)
    check_unchanged(path, stat)
    from .profile import from_directory

    meta = dict(
        id=mid,
        filename=filename,
        fixture=from_directory(path),
        size=stat.st_size,
        modified=modified,
        map=map_name,
        client=text(header.get("client_name")),
        server=text(header.get("server_name")),
        patch=patch,
        geometry=geometry_version,
        mapMatch=patch == MESH_PATCH if legacy else patch in ANALYSIS_PATCHES,
        parser=version("demoparser2"),
        schema=SCHEMA,
        rawCounts={k: len(v) for k, v in raw.items()},
        missing=missing,
        rounds=rounds,
        teams=teams,
        players=players,
        score=score,
        duration=round(duration, 2),
        interval=interval,
        step=step,
        parseSeconds=round(time.perf_counter() - t0, 2),
    )
    write_json(dest / "meta.json", meta)
    if source == "auto":
        ident = (filename + " " + meta["server"]).casefold()
        source = (
            "5e"
            if "5earena" in ident or "5eplay" in ident or "5e对战" in ident
            else "perfect"
            if "perfect world" in ident or "perfectworld" in ident or "完美" in ident
            else "hltv"
            if "hltv" in ident
            else "auto"
        )
    label = (
        f"{teams[0]} vs {teams[1]}" if not all(t.startswith("Team ") for t in teams) else Path(filename).stem
    )
    storage.register(mid, sig, source, label)
    progress(1, "可选择玩家")
    return storage.metadata(mid)
