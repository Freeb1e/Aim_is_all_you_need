"""Gunfire is evidence, not a definition of a duel."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

import numpy as np

from .geometry import F32, angle, direction
from .weapons import CYCLES, GUNS


def runs(indices, gap=1):
    v = np.asarray(indices, dtype=int)
    if not v.size:
        return []
    return np.split(v, np.flatnonzero(np.diff(v) > gap) + 1)


def first(mask, start, stop, stable=1):
    """Return first valid sample in [start,stop] or None. Never coerce missing times to zero."""
    if start is None or stop < start or stable < 1:
        return None
    ok = mask[start : stop + 1]
    if len(ok) < stable:
        return None
    if stable > 1:
        ok = np.lib.stride_tricks.sliding_window_view(ok, stable).all(axis=1)
    return int(start + ok.argmax()) if ok.any() else None


def burst_groups(shots, interval):
    groups = []
    for s in shots:
        if groups:
            prev = groups[-1][-1]
            gap = (s["tick"] - prev["tick"]) * interval
            reset = s["recoil"] == 0 and prev["recoil"] is not None and prev["recoil"] >= 1
            reload = s["ammo"] is not None and prev["ammo"] is not None and s["ammo"] > prev["ammo"]
            cycle = CYCLES.get(s["weapon"], 0.18)
            if prev["weapon"] == s["weapon"] and 0 <= gap <= 1.5 * cycle + 0.001 and not reset and not reload:
                groups[-1].append(s)
                continue
        groups.append([s])
    return groups


def score_shot(tape, shooter, shot, target, i, seen, smoke):
    if not target.present[i] or not shooter.present[i]:
        return None
    origin = np.asarray(shot["origin"] if shot["origin"] is not None else shooter.eye[i], F32)
    f = direction(*shot["angles"]) if shot["angles"] else shooter.forward[i]
    d = target.body(i) - origin
    error = float(np.min(angle(d, f)))
    distance = float(np.linalg.norm(d[1]))
    radius = float(np.degrees(np.arctan2(11, max(distance, 1))))
    limit = radius + (5.2 if seen else 1.15)
    if error > limit:
        return None
    # Smaller angular distance is preferred. A partly hidden opponent can still be the target.
    return max(0, error - radius * 0.50) + (0 if seen else 2.25) + (0.45 if smoke else 0)


def attribute_shots(tape, actor, sights):
    """Direct evidence wins over inferred targets. Keep stray shots unassigned."""
    assignments, uncertain = {}, set()
    for group in burst_groups(actor.shots, tape.interval):
        prior = None
        known = []
        for s in group:
            direct = [h["target"] for h in s["hits"] if h["target"] in sights]
            known.append(direct)
        for seq, s in enumerate(group):
            idx = s["id"]
            if known[seq]:
                assignments[idx] = prior = known[seq][0]
                if len(set(known[seq])) > 1:
                    uncertain.add(idx)
                continue
            i = tape.index(s["tick"])
            upcoming = {k for targets in known[seq + 1 : seq + 4] for k in targets}
            scores = []
            for pid, sight in sights.items():
                score = score_shot(tape, actor, s, sight.target, i, sight.visible[i], sight.smoke[i])
                if score is not None:
                    score -= (prior == pid) * 0.65 + (pid in upcoming) * 0.85
                    if sight.visible[i] or pid in upcoming or pid == prior or score < 2.85:
                        scores.append((score, pid))
            if not scores:
                continue
            scores.sort()
            if len(scores) > 1 and scores[1][0] - scores[0][0] < 0.65:
                uncertain.add(idx)
            assignments[idx] = prior = scores[0][1]
    return assignments, uncertain


@dataclass
class Segment:
    id: str
    target: str
    start: int
    end: int
    override: dict | None = None
    original: dict | None = None


def detect(tape, actor, sights, assignments):
    """Union of visible opportunities, directional shots, hurt and death evidence."""
    outgoing = defaultdict(list)
    for s in actor.shots:
        if s["id"] in assignments:
            outgoing[assignments[s["id"]]].append(tape.index(s["tick"]))
    # Non-gun deaths still terminate the actor's life and count for scoreboard
    # K/D. A grenade elsewhere must not create a target or a scoring opportunity.
    evidence = tape.ev["hits"] + [d for d in tape.ev["deaths"] if d.get("weapon") in GUNS]
    output = []
    for pid, sight in sights.items():
        anchors = set(outgoing[pid])
        for e in evidence:
            if (e["pid"], e["target"]) in ((actor.pid, pid), (pid, actor.pid)):
                anchors.add(tape.index(e["tick"]))
        active = np.flatnonzero(sight.visible)
        # Ignore extremely brief occlusion leaks unless an independent event supports them.
        verified = [run for run in runs(active) if len(run) >= 2 or int(run[0]) in anchors]
        pieces = [np.asarray(sorted(anchors), dtype=int), *verified]
        indices = np.unique(np.concatenate(pieces))
        if not indices.size:
            continue
        split = np.flatnonzero(np.diff(tape.time[indices]) > 0.28) + 1
        for run in np.split(indices, split):
            a, b = int(run[0]), int(run[-1])
            anchored = any(a <= k <= b for k in anchors)
            seen = int(np.count_nonzero(sight.visible[run]))
            if not anchored and (
                seen < 2 or (seen * tape.step_time < 0.09 and np.min(sight.error[run]) > 18)
            ):
                continue
            if not anchored and sight.smoke[run].all() and not (sight.error[run] < 6).any():
                continue
            output.append(Segment(f"{tape.number}_{pid}_{tape.tick(a)}", pid, a, b))
    return sorted(output, key=lambda x: x.start)


def apply_reviews(tape, segments, reviews, actor, sights, assignments):
    """Edits keep stable original ids and change inferred attribution, never raw hits."""
    for key, patch in reviews.items():
        if patch.get("manual") and patch.get("number") == tape.number and patch.get("target") in sights:
            segments.append(
                Segment(key, patch["target"], tape.index(patch["start"]), tape.index(patch["end"]))
            )
    for seg in segments:
        patch = reviews.get(seg.id)
        if not patch:
            continue
        seg.original = {"target": seg.target, "start": tape.tick(seg.start), "end": tape.tick(seg.end)}
        seg.override = patch
        new = patch.get("target", seg.target)
        if new in sights:
            seg.target = new
        seg.start = tape.index(patch.get("start", tape.tick(seg.start)))
        seg.end = tape.index(patch.get("end", tape.tick(seg.end)))
        if seg.start > seg.end:
            seg.start, seg.end = seg.end, seg.start
        for shot in actor.shots:
            if shot["hits"]:
                continue
            i = tape.index(shot["tick"])
            previous = assignments.get(shot["id"])
            if (
                seg.start <= i <= seg.end
                and previous in (seg.original["target"], None)
                and (new != seg.original["target"] or "start" in patch or "end" in patch)
            ):
                assignments[shot["id"]] = seg.target
    return sorted(segments, key=lambda seg: seg.start)
