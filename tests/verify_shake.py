"""Read-only replay check: python -B -m tests.verify_shake [--version 6] [--recompute].

The movement and sustained-fire cohorts are independent checks for review.
A flagged sample is not by itself evidence of a false positive.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter, defaultdict

import numpy as np
import orjson

from aim import storage
from aim.config import DATA, read_json
from aim.shake import analyze_group, measure_motion
from aim.sight import get_sights
from aim.timeline import angular_steps, load_tape

RIFLES = {"AK-47", "M4A1-S", "M4A4", "Galil AR", "FAMAS", "AUG", "SG 553"}


def reports(args):
    # Read existing files even if the app now requires a later analysis version.
    # Use the same preferred or original import as the comparison screen.
    chosen = {}
    fixtures = {}
    for candidate in storage.library():
        if candidate.get("archived") or (args.mid and candidate["id"] != args.mid):
            continue
        key = (candidate["filename"].casefold(), candidate["size"],
               tuple(sorted(p["id"] for p in candidate["players"])),
               tuple((r["start"],r["end"],r["winner"]) for r in candidate["rounds"]))
        prior = fixtures.get(key)
        if prior is None or candidate.get("preferred") or (
            not prior.get("preferred") and candidate["created"] < prior["created"]
        ):
            fixtures[key] = candidate
    for meta in fixtures.values():
        path = DATA / "matches" / meta["id"] / "meta.json"
        for player in meta["players"]:
            pid = player["id"]
            if args.pid and pid != args.pid:
                continue
            key = (meta["id"], pid)
            for report in sorted((path.parent / "reports").glob(f"{pid}-16x9-*.json")):
                version = report.stem.split("-")[-1]
                if not version.isdigit() or (args.version is not None and int(version) != args.version):
                    continue
                if key not in chosen or int(version) > chosen[key][0]:
                    chosen[key] = (int(version), report, meta, player)
    for version, path, meta, player in chosen.values():
        doc = read_json(path)
        expected = (meta["id"], player["id"], "16:9", version)
        if (doc["mid"], doc["pid"], doc["aspect"], doc["algorithm"]) != expected:
            raise ValueError(f"Inconsistent report: {path}")
        yield meta, player, doc


def lateral_change(tape, actor, group, phase):
    """Classify the first target's motion independently, including rejected windows."""
    shot = group["points"][0]
    target = tape.players.get(shot["target"])
    if not target or shot["ambiguous"] or target.side == actor.side:
        return "unknown"
    first = tape.index(group["start"])
    if phase == "first":
        start, end = tape.offset(first, -0.22), first
    else:
        start, end = first, tape.index(group["end"])
    # Average the target's velocity over adjacent ~50 ms intervals along
    # the same perpendicular to the actor-target line at each candidate pivot.
    step = max(1, round(0.05 / tape.step_time))
    valid = False
    stopped = False
    for i in range(start + step, end - step + 1):
        a, b = i - step, i + step
        if not tape.good[a + 1 : b + 1].all() or not target.present[a : b + 1].all() or not actor.present[i]:
            continue
        dx, dy = target.feet[i, :2] - actor.feet[i, :2]
        distance = np.hypot(dx, dy)
        if distance < 1:
            continue
        valid = True
        axis = np.array([-dy, dx]) / distance
        before = (target.feet[i, :2] - target.feet[a, :2]) @ axis / (tape.time[i] - tape.time[a])
        after = (target.feet[b, :2] - target.feet[i, :2]) @ axis / (tape.time[b] - tape.time[i])
        if abs(before) >= 100:
            if abs(after) >= 100 and before * after < 0:
                return "reverse"
            if abs(after) <= 30:
                stopped = True
    if stopped:
        return "stop"
    return "other" if valid else "unknown"


def tally(counts, result):
    counts["total"] += 1
    if result["abnormal"] is None:
        counts["excluded"] += 1
        counts["reasons"][result["reason"] or "unspecified"] += 1
    else:
        counts["valid"] += 1
        counts["abnormal"] += int(result["abnormal"])
    if result["changeOfDirection"]:
        counts["changeOfDirection"] += 1


def counters():
    return dict(total=0, valid=0, abnormal=0, excluded=0, reasons=Counter(), changeOfDirection=0)


def control_checks(tape, actor, group, result, phase, movement, stats, examples):
    """Compare the unmodified camera with known motion controls on the same target path."""
    target = tape.players[group["points"][0]["target"]]
    start = tape.index(result["start"])
    end = tape.index(result["end"])
    ix = slice(start, end + 1)
    ts = tape.time[ix] - tape.time[start]
    vector = target.body(ix)[:, 1] - actor.eye[ix]
    x, y, z = vector.T
    angles = np.degrees(np.column_stack((np.arctan2(y, x), -np.arctan2(z, np.hypot(x, y)))))
    track = np.cumsum(angular_steps(angles), axis=0)
    view = np.cumsum(angular_steps(actor.angles[ix].astype(float)), axis=0)
    travel = np.linalg.norm(np.diff(view, axis=0), axis=1).sum()
    straight = np.linalg.norm(view[-1])
    smooth_pull = bool(
        phase == "spray"
        and group["weapon"] in RIFLES
        and sum(shot["tick"] <= result["end"] for shot in group["points"]) >= 6
        and view[-1, 1] < -1.0
        and straight >= 0.90 * travel
    )
    stop = movement in ("stop", "reverse")
    anchor = group["start"]
    # Rapid reversals often go through zero for several ticks. Look for
    # opposite signs of lateral speed within 200 ms, on the actual valid span.
    line = target.feet[ix, :2] - actor.feet[ix, :2]
    perpendicular = np.column_stack((-line[:, 1], line[:, 0]))
    perpendicular /= np.maximum(np.linalg.norm(perpendicular, axis=1, keepdims=True), 1)
    velocity = np.diff(target.feet[ix, :2], axis=0) / np.diff(ts)[:, None]
    lateral = (velocity * perpendicular[:-1]).sum(axis=1)
    back_and_forth = any(
        abs(v) > 95 and (np.sign(v) * lateral[j + 1 : j + 1 + round(0.2 / tape.step_time)] < -95).any()
        for j, v in enumerate(lateral)
    )

    def count(label, value):
        row = stats[phase + "." + label]
        row["total"] += 1
        row["flagged"] += int(value)
        if label in ("lateralReverse", "smoothPull"):
            kind = label + (".flagged" if value else ".normal")
            if kind not in examples:
                examples[kind] = dict(
                    mid=tape.meta["id"],
                    round=tape.number,
                    tick=anchor,
                    pid=actor.pid,
                    weapon=group["weapon"],
                    spanMs=round(ts[-1] * 1000),
                    **result,
                )

    if back_and_forth:
        count("lateralReverse", result["abnormal"])
    if smooth_pull:
        count("smoothPull", result["abnormal"])
    if result["changeOfDirection"]:
        count("turnTagged", result["abnormal"])
    # Keep player translation, target turns and elevation exactly as recorded.
    # Only the synthetic camera is replaced. A linear drop models a steady pull.
    pull = np.zeros_like(track)
    if phase == "spray":
        pull[:, 1] = -12 * ts
    lag = max(1, round(0.078 / tape.step_time))
    delayed = track[np.maximum(np.arange(len(track)) - lag, 0)] + pull
    for label, camera in (("follow", track + pull), ("lag", delayed)):
        flagged = measure_motion(camera, track, ts, first=phase == "first")["abnormal"]
        count(label, flagged)
        if stop:
            count("stop." + label, flagged)
        if back_and_forth:
            count("reverse." + label, flagged)
    # Positive control: a known, repeated 12 Hz residual on the same movement.
    tremor = track + pull
    tremor[:, 0] += 0.35 * np.sin(2 * np.pi * 12 * ts)
    count("injected", measure_motion(tremor, track, ts, first=phase == "first")["abnormal"])


def verify(args):
    pending = defaultdict(list)
    versions = Counter()
    games = set()
    for meta, player, doc in reports(args):
        games.add(meta["id"])
        versions[str(doc["algorithm"])] += 1
        for group in doc["groups"]:
            pending[meta["id"], group["round"], player["id"]].append((group, player["name"]))
    if not versions:
        raise SystemExit("No matching cached 16:9 reports")
    counts = {phase: defaultdict(counters) for phase in ("first", "spray")}
    examples = {}
    controls = defaultdict(Counter)
    controls_examples = {}
    sources = Counter()
    # A round is loaded once across all players. Geometry is needed only on cache misses.
    for (mid, number, pid), groups in sorted(pending.items()):
        tape = load_tape(mid, number)
        actor = tape.players[pid]
        sights = None
        for group, name in groups:
            shake = None if args.recompute else group.get("shake")
            if shake is None:
                if sights is None:
                    sights = get_sights(tape, actor, True)
                shake = analyze_group(tape, actor, sights, group)
                sources["computed"] += 1
            else:
                sources["cached"] += 1
            for phase in ("first", "spray"):
                result = shake[phase]
                if result is None:
                    continue
                movement = lateral_change(tape, actor, group, phase)
                tags = ["all", movement]
                if movement in ("stop", "reverse"):
                    tags.append("stopOrReverse")
                if (
                    phase == "spray"
                    and group["weapon"] in RIFLES
                    and group["count"] >= 6
                    and not group["transfer"]
                ):
                    tags.append("sustainedRifle")
                for tag in tags:
                    tally(counts[phase][tag], result)
                if result["abnormal"] is None:
                    continue
                control_checks(tape, actor, group, result, phase, movement, controls, controls_examples)
                for tag in ("all", "stopOrReverse", "sustainedRifle"):
                    if tag not in tags:
                        continue
                    key = f"{phase}.{tag}.{'flagged' if result['abnormal'] else 'normal'}"
                    if key not in examples:
                        examples[key] = dict(
                            mid=mid,
                            pid=pid,
                            name=name,
                            filename=tape.meta["filename"],
                            round=number,
                            firstTick=group["start"],
                            weapon=group["weapon"],
                            shots=group["count"],
                            motion=movement,
                            **result,
                        )
    for cohorts in counts.values():
        for row in cohorts.values():
            row["abnormalPct"] = round(100 * row["abnormal"] / row["valid"], 2) if row["valid"] else None
    return dict(
        matches=len(games),
        reportVersions=versions,
        groups=sources,
        phases=counts,
        examples=examples,
        controls=controls,
        controlExamples=controls_examples,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mid", help="Only this match ID")
    parser.add_argument("--pid", help="Only this Steam ID")
    parser.add_argument(
        "--version", type=int, help="Only this report version (default: latest per player/demo)"
    )
    parser.add_argument("--recompute", action="store_true", help="Ignore cached shake fields without saving")
    output = verify(parser.parse_args())
    options = orjson.OPT_INDENT_2 | orjson.OPT_SERIALIZE_NUMPY
    sys.stdout.buffer.write(orjson.dumps(output, option=options) + b"\n")


if __name__ == "__main__":
    main()
