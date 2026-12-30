"""Reproducible coverage and leave-event-out checks on a local sample library.

This is a check against known damage events, not independent human judgment:
a hit is not necessarily the intended target, and misses have no such label.
"""

from __future__ import annotations

import argparse
import copy
from collections import Counter
from pathlib import Path

import numpy as np

from . import storage
from .config import ANALYSIS, SAMPLES, write_json
from .events import attribute_shots, detect
from .sight import get_sights
from .timeline import Tape


def check_player(tape, actor, result, failures):
    sights = get_sights(tape, actor, True)
    shadow = copy.copy(tape)
    shadow.ev = {**tape.ev, "hits": [], "deaths": []}
    hidden = copy.copy(actor)
    hidden.shots = [{**s, "hits": []} for s in actor.shots]
    hidden.hits = hidden.deaths = []
    assignments, uncertain = attribute_shots(shadow, hidden, sights)
    segments = detect(shadow, hidden, sights, assignments)
    for s in actor.shots:
        result["shots"] += 1
        result["withAngle"] += int(bool(s["angles"]))
        result["impactEvents"] += len(s["impacts"])
        labelled = {h["target"] for h in s["hits"] if h["target"] in sights}
        if len(labelled) > 1:
            result["multiple"] += 1
        if len(labelled) != 1:
            continue
        actual = next(iter(labelled))
        i = tape.index(s["tick"])
        label = assignments.get(s["id"])
        covered = any(seg.target == actual and seg.start <= i <= seg.end for seg in segments)
        ambiguous = s["id"] in uncertain
        clear = (
            sights[actual].clean[i]
            and actor.gun_active[i]
            and sum(g.clean[i] for g in sights.values()) == 1
            and not actor.zoom_unknown[i]
        )
        for tag in ["all", "singleVisible"] if clear else ["all"]:
            result[f"{tag}.n"] += 1
            result[f"{tag}.detected"] += int(covered)
            result[f"{tag}.correct"] += int(label == actual)
            result[f"{tag}.uncertain"] += int(ambiguous)
            result[f"{tag}.unassigned"] += int(label is None)
            result[f"{tag}.other"] += int(label is not None and label != actual)
        if label != actual and len(failures) < 30:
            failures.append(
                dict(
                    round=tape.number,
                    tick=s["tick"],
                    shot=s["id"],
                    visible=bool(clear),
                    result="unassigned" if label is None else "other",
                )
            )


def validate(meta):
    result = Counter()
    failures = []
    deviations = []
    for r in meta["rounds"]:
        tape = Tape(meta, r["number"])
        result["rounds"] += 1
        result["gunHurts"] += len(tape.ev["hits"])
        result["linked"] += sum(bool(h.get("shot")) for h in tape.ev["hits"])
        for actor in tape.players.values():
            check_player(tape, actor, result, failures)
            for shot in actor.shots:
                i = tape.index(shot["tick"])
                if actor.scope_shot[i]:
                    result["autoUnzoom"] += 1
                if shot["origin"] and not actor.air[i]:
                    deviations.append(abs(actor.eye[i, 2] - shot["origin"][2]))
    if deviations:
        result["verticalGapP50"] = round(float(np.median(deviations)), 3)
        result["verticalGapP90"] = round(float(np.percentile(deviations, 90)), 3)
    return {"file": meta["filename"], "counts": dict(result), "examples": failures}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path)
    parser.add_argument("--all", action="store_true", help="Include imports from outside the sample folder")
    args = parser.parse_args()
    storage.initialize()
    games = []
    names = {p.name for p in SAMPLES.glob("*.dem")}
    for meta in storage.library():
        if not args.all and meta["filename"] not in names:
            continue
        print("Checking", meta["filename"], flush=True)
        game = validate(meta)
        print(game["counts"], flush=True)
        games.append(game)
    if args.out:
        write_json(args.out, dict(algorithm=ANALYSIS, aspect="16:9", matches=games))


if __name__ == "__main__":
    main()
