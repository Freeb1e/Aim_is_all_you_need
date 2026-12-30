"""Single-target evidence and descriptive aim measurements."""

from __future__ import annotations

import numpy as np

from .events import first
from .geometry import angle, direction, dot, norm
from .kinematics import angular_velocity, edge_allowance, motion_split, tracking_quality
from .sight import Sight
from .weapons import GUNS

MODES = ("hold", "adjust", "holdFlick", "flick", "track", "preaim", "transfer", "prefire", "unknown")
TAGS = ("smoke", "flash", "cover", "body", "wrong", "pre", "multi", "wall", "swap")
MOVEMENT = ("anchor", "peek", "moving", "opponent", "unknown")


def rnd(x, n=2):
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def vec(v, n=3):
    return [rnd(k, n) for k in v]


def percentile(items, q, digits=2):
    valid = [float(v) for v in items if v is not None and np.isfinite(v)]
    return rnd(np.percentile(valid, q), digits) if valid else None


def start_motion(t, actor, sight, vis, stop):
    """Look for sustained camera contribution to closing the signed target error."""
    if vis is None or stop <= vis or sight.cover[vis]:
        return None, False
    begin = max(1, vis - 1)
    end = min(t.n - 1, stop, t.offset(vis, 0.85))
    if end <= begin:
        return None, False
    prev = sight.xy[begin - 1 : end]
    move = actor.move[begin : end + 1]
    gain = dot(prev, move) / np.maximum(norm(prev), 0.0001)
    speed = gain / t.dt[begin : end + 1]
    # Slow corrections can be meaningful when the target spans only a fraction of a degree.
    threshold = float(np.clip(sight.error[vis] * 4, 6, 40))
    good = (speed > threshold) & t.good[begin : end + 1] & (gain > norm(move) * 0.35)
    for k in np.flatnonzero(good):
        ix = int(begin + k)
        if not good[k + 1 : k + 3].any() and speed[k] < max(85, 3 * threshold):
            continue
        if sight.error[min(ix + 2, end)] >= sight.error[ix - 1] and gain[k] < 0.28:
            continue
        ongoing = ix <= vis or (ix < vis + 3 and np.median(actor.turn[max(0, vis - 3) : vis + 1]) > 24)
        return ix, bool(ongoing)
    return None, False


def overshoot(t, actor, sight, start, stop):
    """Only label genuine beyond-edge motion followed by active reversal."""
    if start is None or stop - start < 3:
        return None, None, None
    idx = np.arange(start, stop + 1)
    vector = sight.xy[max(0, start - 1)]
    length = np.linalg.norm(vector)
    if length < 0.18 or not t.good[idx].all():
        return None, None, None
    axis = vector / length
    err = sight.xy[idx] @ axis
    own = (actor.path[idx] - actor.path[max(0, start - 1)]) @ axis
    radius = sight.radius[idx]
    # Subtract fast opponent reversals from the evidence, rather than blaming the shooter.
    if np.ptp(err + own) > max(1.2, length * 0.7):
        return None, None, None
    # A one-dimensional crossing can happen many degrees *below* the head.
    # Check the distance of each sampled segment to the head in the 2-D plane,
    # allowing fast motion that crosses the region entirely between two ticks.
    xy = sight.xy[idx]
    previous = np.vstack((vector, xy[:-1]))
    step = xy - previous
    alpha = np.clip(-dot(previous, step) / np.maximum(dot(step, step), 1e-7), 0, 1)
    close = norm(previous + alpha[:, None] * step) <= radius * 1.12
    visible = sight.clean[idx] & sight.head[idx]
    approach = np.flatnonzero(close & visible)
    if not approach.size:
        return None, None, None
    first_near = int(approach[0])
    # Follow only the first excursion, before unrelated turns or target loss.
    limit = min(len(idx), t.offset(int(idx[first_near]), 0.36) - start + 1)
    excursions = np.flatnonzero(
        ((-err - radius) > np.maximum(0.10, radius * 0.20)) & (own > 0.60 * length) & visible
    )
    excursions = excursions[(excursions >= first_near) & (excursions < limit)]
    if not excursions.size:
        if not visible[first_near:].all():
            return None, None, None
        return 0.0, None, None
    crossed = int(excursions[0])
    returned = np.flatnonzero(close[crossed + 1 : limit] & visible[crossed + 1 : limit])
    if not len(returned):
        return None, None, None
    back = int(crossed + 1 + returned[0])
    k = crossed + int(np.argmin((err + radius)[crossed:back]))
    beyond = float(-err[k] - radius[k])
    if not visible[first_near : back + 1].all() or own[back] > own[k] - max(0.06, 0.35 * beyond):
        return None, None, None
    at = int(idx[k])
    return rnd(beyond), t.ms(int(idx[back]), at), t.tick(at)


def stop_gap(t, actor, shot):
    """Time since a stable low-speed crossing. A display reference, not a weapon accuracy rule."""
    if shot is None or actor.air[shot]:
        return None
    left = t.offset(shot, -0.32)
    right = min(t.n - 1, t.offset(shot, 0.2))
    slow = (actor.speed < 50) & ~actor.air & actor.present
    changes = np.flatnonzero(~slow[left:right] & slow[left + 1 : right + 1]) + left + 1
    if not len(changes):
        return None
    idx = min(changes, key=lambda i: abs(i - shot))
    if slow[idx : min(idx + 2, t.n)].all():
        return t.ms(shot, idx)
    return None


def incoming_fire(t, actor, target, a, b):
    for shot in target.shots:
        if not (t.ticks[a] <= shot["tick"] <= t.ticks[b]):
            continue
        i = t.index(shot["tick"])
        if any(h["target"] == actor.pid for h in shot["hits"]):
            return i
        if shot["hits"] or not actor.present[i]:
            continue
        f = direction(*shot["angles"]) if shot["angles"] else target.forward[i]
        origin = shot["origin"] if shot["origin"] else target.eye[i]
        delta = actor.body(i) - origin
        width = np.degrees(np.arctan2(10, float(norm(delta[1]))))
        if np.min(angle(delta, f)) < 4 + width:
            return i
    return None


def stable_at(t, flags, a, b):
    """Two adjacent, valid samples. No continuity across a dropped game tick."""
    if b <= a:
        return None
    pairs = flags[a:b] & flags[a + 1 : b + 1] & t.good[a + 1 : b + 1]
    return a + int(pairs.argmax()) if pairs.any() else None


def evaluate(t, actor, seg, sights, assignments, uncertain, nearby, last_shot):
    sight = sights[seg.target]
    target = sight.target
    a, b = seg.start, seg.end
    review = seg.override or {}
    tags = review.get("tags", [])
    start_tick, end_tick = t.tick(a), t.tick(b)
    shots = [
        s
        for s in actor.shots
        if start_tick <= s["tick"] <= end_tick
        and (assignments.get(s["id"]) == target.pid or any(h["target"] == target.pid for h in s["hits"]))
    ]
    own_hits = [h for h in actor.hits if h["target"] == target.pid and start_tick <= h["tick"] <= end_tick]
    enemy_hits = [h for h in target.hits if h["target"] == actor.pid and start_tick <= h["tick"] <= end_tick]
    death = next(
        (
            d
            for d in actor.deaths
            if d.get("weapon") in GUNS
            and start_tick <= d["tick"] <= end_tick
            and {d["pid"], d["target"]} == {target.pid, actor.pid}
        ),
        None,
    )
    killed = bool(death and death["pid"] == actor.pid)
    died = bool(death and death["target"] == actor.pid)
    hit = t.index(own_hits[0]["tick"]) if own_hits else None
    received = t.index(enemy_hits[0]["tick"]) if enemy_hits else None
    fire = t.index(shots[0]["tick"]) if shots else None
    focus = fire if fire is not None else (received if received is not None else a)
    shown = first(sight.visible, a, b)
    stable = stable_at(t, sight.visible, a, b)
    clean = stable_at(t, sight.clean, a, b)
    head = stable_at(t, sight.head & sight.clean, a, b)
    enter = first(sight.cover & sight.clean, clean, b)
    enter_head = first(sight.cover_head & sight.clean, clean, b)
    stay = stable_at(t, sight.cover & sight.clean, clean, b) if clean is not None else None
    ref = stable if stable is not None else focus
    before = t.offset(ref, -0.30)
    baseline = np.arange(before, ref)
    start = clean if clean is not None else ref
    started, ongoing = start_motion(t, actor, sight, clean, enter if enter is not None else b)
    stop = min([x for x in (enter, fire, b, t.offset(start, 0.8)) if x is not None and x >= start])
    prefire = (stable is not None and fire is not None and fire < stable) or "pre" in tags
    held = False
    baseline_turn = None
    if len(baseline) > 2 and stable is not None:
        offsets = actor.path[baseline] - np.median(actor.path[baseline], axis=0)
        baseline_turn = float(np.percentile(norm(offsets), 90))
        held = (
            t.time[ref] - t.time[before] >= 0.20
            and baseline_turn <= 1.5
            and np.median(actor.turn[baseline]) < 14
            and np.median(actor.speed[baseline]) < 95
            and np.all(t.good[baseline])
            and np.all(actor.gun_active[baseline] & actor.present[baseline])
            and not any(t.ticks[before] <= s["tick"] < t.ticks[ref] for s in actor.shots)
            and sight.error[ref] < 16
        )
    pre_speed = float(np.median(actor.speed[before : ref + 1]))
    opponent_speed = float(np.median(target.speed[before : ref + 1]))
    movement = (
        "moving"
        if pre_speed > 80 and opponent_speed > 80
        else "peek"
        if pre_speed > 80
        else "opponent"
        if opponent_speed > 80
        else "anchor"
    )
    # Combine all rotation before the first shot/entry with actual target closure.
    sweep = np.arange(start, max(stop + 1, start + 1))
    travel = float(norm(actor.move[sweep]).sum())
    net = np.linalg.norm(actor.path[stop] - actor.path[start])
    peak = float(np.max(actor.turn[sweep]))
    amplitude = float(np.max(sight.error[sweep]) - np.min(sight.error[sweep]))
    split = motion_split(actor, sight, start, stop) if clean is not None and stop > start else None
    scale = max(2, 2 * sight.radius[start])
    strength = float(min(net / scale, peak / 80, amplitude / 1.2))
    fast = bool(started is not None and strength >= 1 and split and split["rotation"] > 0.45)
    # Preserve the continuous descriptors beside the class and mark threshold-sensitive decisions.
    borderline = bool(started is not None and 0.8 <= strength <= 1.2)
    already = bool(clean is not None and sight.cover[clean])
    transfer = False
    if fire is not None and shots:
        previous = last_shot.get(shots[0]["id"])
        if previous and previous[0] != target.pid and 0 <= t.time[fire] - t.time[previous[1]] < 0.32:
            transfer = True
    if "swap" in tags or transfer:
        mode = "transfer"
    elif prefire:
        mode = "prefire"
    elif clean is None:
        mode = "unknown"
    elif held:
        mode = "holdFlick" if fast else ("adjust" if started is not None and net > 0.35 else "hold")
    elif fast:
        mode = "flick"
    elif already or (net < 0.55 and enter is not None):
        mode = "preaim"
    elif t.time[b] - t.time[start] >= 0.23 and enter is not None and travel > 0.4:
        mode = "track"
    else:
        mode = "unknown"

    flags = []
    risk_end = max(ref, min(b, focus if fire is not None else t.offset(ref, 0.35)))
    key = slice(a, risk_end + 1)
    if (death and death["smoke"]) or sight.smoke[key].any() or "smoke" in tags:
        flags.append("smoke")
    if (killed and death["blind"]) or actor.flash[key].max() > 0.05 or "flash" in tags:
        flags.append("flash")
    if sight.blocker[key].any() or "cover" in tags:
        flags.append("cover")
    if (death and death["pen"] > 0) or "wall" in tags:
        flags.append("wall")
    if (nearby[key] > 1).any() or any(s["id"] in uncertain for s in shots) or "multi" in tags:
        flags.append("multi")
    if clean is None:
        flags.append("unseen")
    if prefire:
        flags.append("pre")
    if not t.meta["mapMatch"]:
        flags.append("map")
    if fire is not None and actor.scope_shot[fire]:
        flags.append("scopeShot")
    if actor.zoom_unknown[key].any() or np.ptp(actor.fov[key]) > 0:
        flags.append("zoom")
    if not t.good[max(1, a) : risk_end + 1].all():
        flags.append("gap")
    if not actor.gun_active[ref]:
        flags.append("unarmed")
    if fire is not None and stable is not None and fire > stable:
        exposed = sight.clean[stable : fire + 1]
        if not actor.gun_active[stable : fire + 1].all():
            flags.append("switch")
        if t.time[fire] - t.time[stable] > 1.2 and (exposed.mean() < 0.82 or travel > 45):
            flags.append("interrupted")
    if not actor.present[key].any() or not target.present[key].any():
        flags.append("absent")
    if ongoing:
        flags.append("moving")
    if "body" in tags:
        flags.append("body")
    if "wrong" in tags:
        flags.append("wrong")
    serious = {"smoke", "flash", "wall", "unseen", "gap", "absent", "wrong"}
    exclude = serious | {"zoom", "cover", "map", "pre", "unarmed", "multi", "switch", "interrupted"}
    timed = not exclude.intersection(flags)
    confidence = (
        "low"
        if serious.intersection(flags)
        else (
            "medium"
            if not timed or "scopeShot" in flags or (not own_hits and not enemy_hits and not death)
            else "high"
        )
    )
    if shots and assignments.get(shots[0]["id"]) != target.pid:
        flags.append("multiHit")
        timed = False
        confidence = "medium" if confidence == "high" else confidence
    if not timed and mode in ("flick", "holdFlick", "adjust", "hold", "track", "preaim") and clean is None:
        mode = "unknown"
    if review.get("mode") in MODES:
        mode = review["mode"]
        held = mode in ("hold", "adjust", "holdFlick")
        fast = mode in ("flick", "holdFlick") or (mode == "transfer" and fast)
    if review.get("movement") in MOVEMENT:
        movement = review["movement"]
    aim_end = min(b, t.offset(start, 0.85))
    if fire is not None:
        aim_end = min(aim_end, fire)
    over, recover, peak_tick = (
        overshoot(t, actor, sight, started, aim_end)
        if timed and not transfer and "body" not in tags and head is not None and head <= aim_end
        else (None, None, None)
    )
    # Version-mismatched geometry is usable for explicitly labelled inspection.
    # Its time estimates remain excluded from strict player comparisons.
    estimate = "map" in flags and not (exclude - {"map"} | {"multiHit"}).intersection(flags)
    active = clean is not None and (timed or estimate)
    first_hit = None
    if shots and t.meta["rawCounts"]["player_hurt"]:
        first_hit = any(h["target"] == target.pid for h in shots[0]["hits"])
    hit_seq = next(
        (k + 1 for k, s in enumerate(shots) if any(h["target"] == target.pid for h in s["hits"])), None
    )
    if started is not None and enter is not None and enter > started and t.good[started : enter + 1].all():
        path_indices = slice(started, enter + 1)
        length = float(norm(actor.move[path_indices]).sum())
        turn_speed = rnd(length / (t.time[enter] - t.time[started - 1]), 1)
        efficiency = (
            rnd(min(1.0, np.linalg.norm(actor.path[enter] - actor.path[started - 1]) / length), 3)
            if length > 0
            else None
        )
        speed95 = rnd(np.percentile(actor.turn[path_indices], 95), 1)
    else:
        turn_speed = speed95 = efficiency = None
    shot_error = None
    if fire is not None and shots[0]["angles"] and shots[0]["origin"]:
        head_delta = target.eye[fire] - shots[0]["origin"]
        shot_error = rnd(angle(direction(*shots[0]["angles"]), head_delta))
    # Entry and tracking are evaluated on clear, recorded samples only.
    window = np.arange(start, b + 1)
    visible = window[sight.clean[window]]
    contiguous = visible[1:][(np.diff(visible) == 1) & t.good[visible[1:]]]
    cover_time = None
    if len(contiguous):
        cover_time = rnd(float(t.dt[contiguous][sight.cover[contiguous]].sum() / t.dt[contiguous].sum()), 3)
    tracking = visible[visible >= enter] if enter is not None else np.array([], dtype=int)
    return_at = incoming_fire(t, actor, target, a, b)
    returned = return_at is not None
    facing = rnd(sight.reverse[focus], 1)
    front = (
        "exchange"
        if returned and shots
        else "facing"
        if facing is not None and facing < 50
        else "side"
        if facing is not None and facing < 125
        else "back"
    )
    if not shots and (received is not None or died):
        front = "attacked"
    # Opponent visibility is conditional on the same aspect, never measured client settings.
    other_vis = None
    other_censored = False
    if returned or shots or enemy_hits:
        earlier = t.offset(a, -0.60)
        reverse = Sight(t, target, actor, sight.wide, (earlier, b))
        other_vis = stable_at(t, reverse.clean, earlier, b)
        other_censored = other_vis is not None and other_vis == earlier
    edge = edge_allowance(actor, target, start, t.meta["map"], t.meta["geometry"]) if active and held else None
    omega = angular_velocity(t, actor, target, clean, min(b, t.offset(start, 0.12)))
    split_passive = split.pop("passive") if split else None
    has_entered = enter is not None and fire is not None and enter <= fire
    exited = first(~sight.cover, enter, fire) if has_entered else None
    moving_track = tracking[(target.speed[tracking] > 30) & t.good[tracking]]
    q = tracking_quality(t, actor, sight, moving_track) if active else None
    outcome = (
        "kill"
        if killed
        else "death"
        if died
        else "hit"
        if own_hits
        else ("miss" if t.meta["rawCounts"]["player_hurt"] else "unconfirmed")
        if shots
        else "received"
        if enemy_hits
        else "contact"
    )
    first_error = rnd(sight.error[fire]) if fire is not None else None
    loc = str(actor.place[ref])
    return {
        "id": seg.id,
        "round": t.number,
        "target": target.pid,
        "side": "CT" if actor.side == 3 else "T",
        "start": start_tick,
        "end": end_tick,
        "focus": t.tick(focus),
        "weapon": shots[0]["weapon"] if shots else str(actor.gun[ref]),
        "place": loc,
        "enemyPlace": str(target.place[ref]),
        "position": vec(actor.feet[ref], 1),
        "enemyPosition": vec(target.feet[ref], 1),
        "distance": rnd(sight.distance[ref], 0),
        "mode": mode,
        "movement": movement,
        "held": bool(held),
        "fast": fast,
        "borderline": borderline,
        "initialTurn": rnd(net, 3),
        "turnThreshold": rnd(scale, 3),
        "closure": rnd(amplitude, 3),
        "preSpeed": rnd(pre_speed, 1),
        "preTurn": rnd(np.median(actor.turn[baseline]), 2) if baseline.size else None,
        "split": split,
        "edge": edge,
        "targetRate": omega,
        "track": q,
        "enemyCensored": other_censored,
        "sightLeadMs": t.ms(other_vis, clean) if active and not other_censored else None,
        "shotLeadMs": t.ms(return_at, fire) if front == "exchange" else None,
        "damageLeadMs": t.ms(received, hit),
        "leftBeforeFire": exited is not None if has_entered else None,
        "front": front,
        "facing": facing,
        "returned": returned,
        "outcome": outcome,
        "flags": flags,
        "confidence": confidence,
        "timed": timed,
        "estimate": estimate,
        "ignored": bool(review.get("ignored") or "wrong" in tags),
        "review": review or None,
        "original": seg.original,
        "opponents": int(max(nearby[a : b + 1])),
        "eventTicks": {
            name: t.tick(ix)
            for name, ix in (
                ("show", shown),
                ("visible", stable),
                ("clear", clean),
                ("head", head),
                ("move", started),
                ("enter", enter),
                ("enterHead", enter_head),
                ("stay", stay),
                ("leave", exited),
                ("passive", split_passive),
                ("enemyVisible", other_vis),
                ("enemyFire", return_at),
                ("fire", fire),
                ("hit", hit),
                ("received", received),
            )
        }
        | {"death": death["tick"] if death else None, "overshoot": peak_tick},
        "shots": [s["id"] for s in shots],
        "hitShots": len({h["shot"] for h in own_hits if h.get("shot")}),
        "firstHit": first_hit,
        "hitSeq": hit_seq,
        "damage": sum(h["damage"] for h in own_hits),
        "damageTaken": sum(h["damage"] for h in enemy_hits),
        "headshot": bool(killed and death["head"]),
        "durationMs": t.ms(b, a),
        "activeMs": round(float(t.dt[contiguous].sum()) * 1000),
        "startOffset": vec(-sight.xy[head]) if head is not None else None,
        "startError": rnd(sight.error[head]) if head is not None else None,
        "firstVisibleError": rnd(sight.closest[stable]) if stable is not None else None,
        "firstVisibleOffset": vec(-sight.xy[stable]) if stable is not None and sight.head[stable] else None,
        "bodyStartError": rnd(angle(target.body(start)[1] - actor.eye[start], actor.forward[start]))
        if clean is not None
        else None,
        "headWidth": rnd(sight.radius[head] * 2) if head is not None else None,
        "already": already if clean is not None else None,
        "alreadyHead": bool(sight.cover_head[head]) if head is not None else None,
        "firstError": first_error,
        "firstChest": rnd(angle(target.body(fire)[1] - actor.eye[fire], actor.forward[fire]))
        if fire is not None
        else None,
        "firstEdge": rnd(sight.closest[fire]) if fire is not None else None,
        "firstHeadVisible": bool(sight.head[fire]) if fire is not None else None,
        "firstCrouch": bool(actor.duck[fire] > 0.5) if fire is not None else None,
        "shotError": shot_error,
        "firstCover": bool(sight.cover[fire]) if fire is not None and sight.visible[fire] else None,
        "firstOffset": vec(-sight.xy[fire]) if fire is not None else None,
        "firstSpeed": rnd(actor.speed[fire], 1) if fire is not None and t.good[fire] else None,
        "firstAir": bool(actor.air[fire]) if fire is not None else None,
        "stopMs": stop_gap(t, actor, fire) if active else None,
        "startMs": t.ms(started, clean) if active and not ongoing and not already else None,
        "acquireMs": t.ms(enter, started)
        if active and started is not None and enter is not None and enter >= started
        else None,
        "entryMs": t.ms(enter, clean) if active else None,
        "triggerMs": t.ms(fire, enter) if active else None,
        "fireMs": t.ms(fire, clean) if active else (t.ms(fire, stable) if prefire else None),
        "hitMs": t.ms(hit, clean) if active else None,
        "fireToHitMs": t.ms(hit, fire),
        "travel": rnd(travel),
        "turnSpeed": turn_speed if active else None,
        "turnP95": speed95 if active else None,
        "peakTurn": rnd(peak, 1),
        "efficiency": efficiency if active else None,
        "overshoot": over,
        "recoveryMs": recover,
        "coverRatio": cover_time if active else None,
        "trackError": rnd(np.median(sight.error[moving_track])) if q else None,
        "baselineTurn": rnd(baseline_turn),
        "speed": rnd(pre_speed, 1),
        "enemySpeed": rnd(opponent_speed, 1),
    }
