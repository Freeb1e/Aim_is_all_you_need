"""Print a compact, prediction-blind observation sheet for model-assisted QA.

Use only public cases, round tapes, basic projection and static ray tests here.
Do not load the analysis report, target inference or mode classifier. The
observations share the map and input states, so cannot establish human accuracy.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np

from aim import storage
from aim.audit import public_deck
from aim.config import write_json
from aim.geometry import angle, in_view, world
from aim.timeline import Tape


def describe(item):
    tape = Tape(storage.metadata(item["mid"]), item["round"])
    actor = tape.players[item["pid"]]
    ids = sorted(p for p, t in tape.players.items() if t.side != actor.side)
    start, end, focus = [tape.index(item[k]) for k in ("start", "end", "focus")]
    short = item["kind"] == "case"
    a, b = (max(start, focus - 68), min(end, focus + 37)) if short else (start, end)
    first, stop = (max(a, focus - 24), min(b, focus + 20)) if short else (a, b)
    shots = [tape.index(s["tick"]) for s in actor.shots if a <= tape.index(s["tick"]) <= b]

    def who(uid):
        return ids.index(uid) if uid in ids else -1

    events = []
    for kind in ("hits", "deaths"):
        for e in tape.ev[kind]:
            k = tape.index(e["tick"])
            if not a <= k <= b:
                continue
            if e["pid"] == actor.pid and e["target"] in ids:
                events.append((k, ("H" if kind == "hits" else "K") + str(who(e["target"]))))
            if e["target"] == actor.pid and e["pid"] in ids:
                events.append((k, ("D" if kind == "hits" else "X") + str(who(e["pid"]))))
    labels = []
    if short:
        labels.append("F" + ",".join(str(k - focus) for k in shots if k >= focus - 32))
    else:
        labels.append("F" + ",".join(str(tape.tick(k)) for k in shots))
    labels.extend(
        s + "@" + str(k - focus if short else tape.tick(k))
        for k, s in sorted(events)
        if not short or k >= focus - 30
    )
    ix = np.arange(a, b + 1)
    eye = actor.eye[ix]
    axes = tuple(x[ix] for x in actor.axes)
    for idx, pid in enumerate(ids):
        target = tape.players[pid]
        valid = target.present[ix] & actor.present[ix]
        if not valid.any():
            continue
        delta = target.eye[ix] - eye
        error = angle(actor.forward[ix], delta)
        visible = np.zeros(len(ix), bool)
        # Independently chosen vertical sample strip and torso flanks.
        for drop, side in [(1, 0), (8, 0), (27, 0), (17, 8), (17, -8), (39, 0)]:
            endpt = target.eye[ix].copy()
            endpt[:, 2] -= drop * (1 - target.duck[ix] * 0.24)
            endpt[:, :2] += target.axes[1][ix, :2] * side
            candidate = np.flatnonzero(valid & ~visible & in_view(endpt - eye, axes, actor.fov[ix], True))
            if len(candidate):
                visible[candidate] = world().clear(eye[candidate], endpt[candidate])
        shown = ix[visible]
        runs = np.split(shown, np.flatnonzero(np.diff(shown) > 8) + 1)
        for run in runs:
            if len(run) < 2 or run[0] > stop or run[-1] < first:
                continue
            x, y = int(run[0]), int(run[-1])
            if short:
                u = max(0, x - 19)
                z = min(y, focus + 8, x + 35)
                if z < x:
                    continue
                speed = np.median(actor.speed[u : x + 1])
                base = np.linalg.norm(np.ptp(actor.path[u : x + 1], axis=0))
                close = np.argmin(error[x - a : z - a + 1]) + x
                turn = np.linalg.norm(actor.path[x] - actor.path[close])
                peak = np.max(actor.turn[x : close + 1])
                final = error[close - a]
                earlier = error[x - a]
                arg = np.arange(x, z + 1, 5)
                series = ",".join(str(round(float(v), 1)) for v in error[arg - a])
                labels.append(
                    f"{idx}:{x - focus}~{y - focus} b{base:.1f}/{speed:.0f} e{earlier:.1f}>{final:.1f} m{turn:.1f}/{peak:.0f} [{series}]"
                )
            else:
                labels.append(f"{idx}:{tape.tick(x)}~{tape.tick(y)}({len(run)}f/{error[run - a].min():.1f}°)")
        if short and not any(x.startswith(f"{idx}:") for x in labels):
            i = focus - a
            if valid[i] and error[i] < 12:
                labels.append(f"{idx}:blocked/{error[i]:.1f}")
    return dict(id=item["id"], opponents=ids, evidence=" ".join(labels))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    data = public_deck()
    sheets = [describe(item) for item in data["items"]]
    write_json(args.output, sheets)
    print("Wrote", len(sheets), "observation sheets")


if __name__ == "__main__":
    main()
