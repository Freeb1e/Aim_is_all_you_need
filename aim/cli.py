"""Reproducible import and offline cache priming for local demo collections."""

import argparse
from pathlib import Path

from . import storage
from .config import ASPECTS, SAMPLES, SOURCES
from .ingest import ingest
from .prepare import install
from .report import analyze


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="*", type=Path, help="CS2 .dem files to import")
    parser.add_argument("--samples", action="store_true", help="Import miragedemo/*.dem")
    parser.add_argument("--source", choices=SOURCES, default="auto")
    parser.add_argument("--player", help="Precompute a player by display name or Steam ID. '*' selects all")
    parser.add_argument("--aspect", choices=(*ASPECTS, "both"), default=ASPECTS[0])
    parser.add_argument("--force", action="store_true", help="Recompute reports, preserving imported matches")
    args = parser.parse_args()
    install()
    storage.initialize()
    paths = args.files + (sorted(SAMPLES.glob("*.dem")) if args.samples else [])
    matches = [ingest(p, source=args.source) for p in paths] if paths else storage.library()
    for m in matches:
        print(m["id"], m["label"], m["score"], "·", len(m["rounds"]), "rounds", flush=True)
        if not args.player:
            continue
        for p in m["players"]:
            if args.player.lower() not in (p["name"].lower(), p["id"], "*"):
                continue
            for aspect in ASPECTS if args.aspect == "both" else [args.aspect]:
                report = analyze(m["id"], p["id"], aspect, force=args.force)
                s = report["summary"]
                print(" ", p["name"], aspect, s["contacts"], s["timed"], s["gunShots"], flush=True)


if __name__ == "__main__":
    main()
