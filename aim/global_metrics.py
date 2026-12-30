"""Independent pools for gun-up time, continuous shooting, and observed impacts."""

from __future__ import annotations

from collections import defaultdict

import numpy as np

from .events import burst_groups, runs
from .geometry import F32, basis, direction, norm, offsets
from .metrics import percentile, rnd, vec
from .weapons import SHOTGUNS


def jitter_fit(values, seconds):
    """Detrend a batch of continuous 2-D angular windows via least squares."""
    x = seconds - seconds.mean(axis=1, keepdims=True)
    y = values - values.mean(axis=1, keepdims=True)
    slope = np.einsum("ij,ijk->ik", x, y) / np.maximum(np.sum(x * x, axis=1)[:, None], 1e-10)
    residual = y - x[:, :, None] * slope[:, None, :]
    rms = np.sqrt(np.mean(residual * residual, axis=1))
    return rms, slope, residual


def stability(tape, actor, sights):
    # Overlap is for inspecting transients. Exposure uses a per-sample union, not sum of windows.
    shot_mask = np.zeros(tape.n, bool)
    for shot in actor.shots:
        i = tape.index(shot["tick"])
        shot_mask[max(0, i - 1) : tape.offset(i, 0.28) + 1] = True
    hurt_mask = np.zeros(tape.n, bool)
    for e in tape.ev["hits"]:
        if e["target"] == actor.pid:
            i = tape.index(e["tick"])
            hurt_mask[i : tape.offset(i, 0.22) + 1] = True
    base = actor.gun_active & actor.alive & tape.good
    eligible = base & ~shot_mask & ~hurt_mask & ~actor.air & (actor.flash < 0.05)
    eligible &= ~actor.zoom_unknown & (actor.turn < 92)
    eligible[1:] &= (actor.gun[1:] == actor.gun[:-1]) & (actor.fov[1:] == actor.fov[:-1])
    width = max(5, round(0.50 / tape.step_time))
    stride = max(2, width // 2)
    starts = [
        np.arange(run[0], run[-1] - width + 2, stride)
        for run in runs(np.flatnonzero(eligible))
        if len(run) >= width
    ]
    summary = dict(
        round=tape.number,
        held=rnd(tape.dt[base].sum()),
        usable=0,
        firing=rnd(tape.dt[base & shot_mask].sum()),
        shots=len(actor.shots),
        side="CT" if actor.side == 3 else "T",
        scoped=int(np.sum(actor.scoped & base)),
    )
    if not starts:
        return [], summary
    ids = np.concatenate(starts)[:, None] + np.arange(width)[None, :]
    x = actor.path[ids]
    moments = tape.time[ids]
    rms, slope, resid = jitter_fit(x, moments)
    jitter = norm(rms)
    p95 = np.percentile(norm(resid), 95, axis=1)
    delta = np.diff(resid, axis=1)
    changes = (
        ((delta[:, 1:] * delta[:, :-1]) < 0)
        & (np.abs(delta[:, 1:]) > 0.018)
        & (np.abs(delta[:, :-1]) > 0.018)
    ).sum(axis=(1, 2))
    velocity = np.median(actor.speed[ids], axis=1)
    # Following has to be sustained on one moving target. Two players crossing
    # the reticle for a moment are not a single tracking reference.
    follows = []
    for sight in sights.values():
        visible = sight.clean & sight.head & (sight.error < 7) & (sight.target.speed > 24)
        follows.append(visible[ids].mean(axis=1) >= 0.5)
    count = np.sum(follows, axis=0) if follows else np.zeros(len(ids))
    # A held point and a moving pre-aim are deliberately different populations.
    output = []
    covered = np.zeros(tape.n, dtype=bool)
    for k, indices in enumerate(ids):
        if abs(moments[k, -1] - moments[k, 0] + tape.step_time - 0.5) > 0.09:
            continue
        if np.linalg.norm(slope[k]) > 35 and count[k] != 1:
            continue
        count_updates = int(np.count_nonzero(actor.turn[indices] > 0.02))
        mid = int(indices[width // 2])
        kind = "follow" if count[k] == 1 else "still" if velocity[k] < 36 else "mobile"
        relative_rms = None
        target = None
        if kind == "follow":
            sg = next(s for s, v in zip(sights.values(), follows, strict=True) if v[k])
            target = sg.pid
            if np.all(sg.clean[indices] & sg.head[indices]) and np.max(sg.error[indices]) < 12:
                relative = jitter_fit(sg.xy[indices][None, :, :], moments[k : k + 1])[0]
                relative_rms = rnd(norm(relative[0]), 4)
        span = tape.dt[indices].sum()
        # Perfectly still periods count toward held time but not estimated jitter percentiles.
        quality = count_updates >= max(3, round(width * 0.08))
        output.append(
            dict(
                round=tape.number,
                tick=tape.tick(mid),
                start=tape.tick(indices[0]),
                end=tape.tick(indices[-1]),
                side=summary["side"],
                place=str(actor.place[mid]),
                weapon=str(actor.gun[mid]),
                kind=kind,
                target=target,
                relative=relative_rms,
                quality=bool(quality),
                rms=rnd(jitter[k], 4),
                x=rnd(rms[k, 0], 4),
                y=rnd(rms[k, 1], 4),
                p95=rnd(p95[k], 4),
                reversals=rnd(changes[k] / span, 1),
                drift=rnd(np.linalg.norm(slope[k])),
                speed=rnd(velocity[k], 1),
                updates=count_updates,
            )
        )
        if quality:
            covered[indices] = True
    summary["usable"] = rnd(tape.dt[covered].sum())
    return output, summary


def relative_angle(yaw_pitch, ref):
    if yaw_pitch is None or ref is None:
        return None
    return vec(offsets(direction(*yaw_pitch), basis(*ref)))


def circle(points):
    """Euclidean geometric median and empirical angular coverage radii."""
    if len(points) < 2:
        return {"count": len(points), "center": None, "r50": None, "r90": None}
    x = np.asarray(points, dtype=float)
    center = np.median(x, axis=0)
    for _ in range(48):
        w = 1 / np.maximum(norm(x - center), 1.0e-6)
        c = np.average(x, weights=w, axis=0)
        if np.linalg.norm(c - center) < 1.0e-5:
            break
        center = c
    r = norm(x - center)
    # ceil rank guarantees at least the requested number of observations.
    ordered = np.sort(r)
    return dict(
        count=len(points),
        center=vec(center),
        r50=rnd(ordered[int(np.ceil(len(r) * 0.5)) - 1], 3) if len(r) >= 5 else None,
        r90=rnd(ordered[int(np.ceil(len(r) * 0.90)) - 1], 3) if len(r) >= 10 else None,
        spread=vec(x.std(axis=0)),
    )


def sprays(tape, actor, sights, assigned, uncertain):
    output = []
    for group in burst_groups(actor.shots, tape.interval):
        first = group[0]
        i0 = tape.index(first["tick"])
        gun = first["weapon"]
        ref = actor.angles[i0]
        fire_ref = first["angles"]
        samples = []
        previous = None
        swap = False
        eliminated = set()
        for k, s in enumerate(group, 1):
            i = tape.index(s["tick"])
            pid = assigned.get(s["id"])
            target_dir = None
            if pid and previous and pid != previous:
                swap = True
            if pid:
                previous = pid
            if pid in sights and s["angles"] and s["origin"] and s["id"] not in uncertain:
                sg = sights[pid]
                if sg.head[i] and sg.clean[i] and sg.target.present[i]:
                    delta = sg.target.eye[i] - s["origin"]
                    target_dir = vec(-offsets(np.asarray(delta), basis(*s["angles"])))
            # Only a single attributable, non-penetrating, single-projectile impact is eligible.
            impact = None
            if (
                len(s["impacts"]) == 1
                and s["origin"]
                and gun not in SHOTGUNS
                and fire_ref
                and not any(d["tick"] == s["tick"] and d["pen"] for d in actor.deaths)
            ):
                delta = np.asarray(s["impacts"][0], F32) - s["origin"]
                if np.linalg.norm(delta) > 1:
                    impact = vec(offsets(delta, basis(*fire_ref)))
            targets = [h for h in s["hits"] if h["target"] in sights]
            post_kill = bool(eliminated and not targets and (not pid or pid in eliminated))
            for hit in targets:
                if hit.get("hp") == 0:
                    eliminated.add(hit["target"])
            samples.append(
                dict(
                    tick=s["tick"],
                    id=s["id"],
                    seq=k,
                    target=pid,
                    ambiguous=s["id"] in uncertain,
                    postKill=post_kill,
                    onTarget=bool(
                        pid
                        and pid in sights
                        and sights[pid].target.present[i]
                        and s["id"] not in uncertain
                        and not post_kill
                    ),
                    view=relative_angle(actor.angles[i], ref),
                    fire=relative_angle(s["angles"], fire_ref),
                    aim=target_dir,
                    aimError=rnd(np.linalg.norm(target_dir), 3) if target_dir is not None else None,
                    impact=impact,
                    hit=bool(targets),
                    parts=[x["part"] for x in targets],
                    damage=sum(h["damage"] for h in targets),
                    rawImpactCount=len(s["impacts"]),
                    recoil=rnd(s["recoil"]),
                    inaccuracy=rnd(s["inaccuracy"], 5),
                    speed=rnd(actor.speed[i], 1),
                )
            )
        dirs = [x["fire"] for x in samples if x["fire"] is not None]
        impacts = [x["impact"] for x in samples if x["impact"] is not None]
        output.append(
            dict(
                id=first["id"],
                round=tape.number,
                start=first["tick"],
                end=group[-1]["tick"],
                weapon=gun,
                side="CT" if actor.side == 3 else "T",
                place=str(actor.place[i0]),
                crouch=bool(actor.duck[i0] > 0.5),
                moving=bool(actor.speed[i0] > 50),
                transfer=swap,
                distance=rnd(sights[first_target].distance[i0], 0)
                if (first_target := next((x["target"] for x in samples if x["target"] in sights), None))
                else None,
                count=len(group),
                hits=sum(x["hit"] for x in samples),
                followThrough=sum(x["postKill"] for x in samples),
                points=samples,
                fireCircle=circle(dirs),
                impactCircle=circle(impacts),
            )
        )
    return output


def mean_path(groups, layer):
    series = defaultdict(list)
    for group in groups:
        if layer == "aim" and group["transfer"]:
            continue
        for pt in group["points"]:
            if pt[layer] is not None:
                series[pt["seq"]].append(pt[layer])
    result = []
    for k, pts in sorted(series.items()):
        arr = np.asarray(pts)
        result.append(
            dict(
                seq=k,
                n=len(pts),
                mean=vec(arr.mean(axis=0)),
                median=vec(np.median(arr, axis=0)),
                std=vec(arr.std(axis=0)),
            )
        )
    return result


def rollup(duels, groups, windows, rounds):
    active = [x for x in duels if not x["ignored"]]
    timed = [x for x in active if x["timed"]]
    primary = [x for x in timed if x["shots"] and x["firstHit"] is not None]
    stable = [w["rms"] for w in windows if w["quality"] and w["kind"] == "still"]
    stats = {
        k: percentile([x[k] for x in timed], 50, 3)
        for k in (
            "startError",
            "fireMs",
            "entryMs",
            "acquireMs",
            "turnSpeed",
            "startMs",
            "firstSpeed",
            "overshoot",
        )
    }
    return {
        **stats,
        "contacts": len(active),
        "timed": len(timed),
        "engaged": sum(e["outcome"] != "contact" for e in active),
        "firstHits": sum(e["firstHit"] for e in primary),
        "firstN": len(primary),
        "gunShots": sum(g["count"] for g in groups),
        "hitShots": sum(g["hits"] for g in groups),
        "groupCount": sum(g["count"] >= 5 for g in groups),
        "impactCount": sum(g["impactCircle"]["count"] for g in groups),
        "directionCount": sum(g["fireCircle"]["count"] for g in groups),
        "jitter": percentile(stable, 50, 4),
        "jitter90": percentile(stable, 90, 4),
        "jitterN": len(stable),
        "held": rnd(sum(r["held"] for r in rounds), 1),
        "usable": rnd(sum(r["usable"] for r in rounds), 1),
    }
