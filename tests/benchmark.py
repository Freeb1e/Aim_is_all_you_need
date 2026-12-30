"""Small repeatable local performance baseline in a disposable catalog."""

from __future__ import annotations

import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import psutil

from aim.config import DATA, MESH, ROOT, SAMPLES


def baseline():
    from aim import storage
    from aim.ingest import ingest
    from aim.replay import clip
    from aim.report import analyze, cached_report

    storage.initialize()
    source = SAMPLES / "spirit-vs-mouz-m2-mirage.dem"
    m = ingest(source, source="hltv")
    mid = m["id"]
    pid = next(p["id"] for p in m["players"] if p["name"] == "donk")
    enemy = next(p["id"] for p in m["players"] if p["name"] == "xertioN")
    doc = analyze(mid, pid, "16:9")

    def typical(fn, repetitions=11):
        elapsed = []
        for _ in range(repetitions):
            t0 = time.perf_counter()
            fn()
            elapsed.append((time.perf_counter() - t0) * 1000)
        return round(statistics.median(elapsed), 2)

    def replay():
        return clip(mid, pid, "16:9", 7, 55264, 55428, enemy)

    t0 = time.perf_counter()
    replay()
    first = (time.perf_counter() - t0) * 1000
    print(
        json.dumps(
            dict(
                size_MiB=round(source.stat().st_size / 1024**2, 1),
                import_sec=m["parseSeconds"],
                player_sec=doc["seconds"],
                cached_report_ms=typical(lambda: cached_report(mid, pid, "16:9")),
                clip_first_ms=round(first, 2),
                clip_warm_ms=typical(replay),
            )
        )
    )


def run():
    with tempfile.TemporaryDirectory(prefix="benchmark-", dir=DATA) as raw:
        dst = Path(raw) / MESH.relative_to(DATA)
        dst.parent.mkdir(parents=True)
        shutil.copyfile(MESH, dst)
        peak = 0
        with subprocess.Popen(
            [sys.executable, "-m", "tests.benchmark", "--worker"],
            env={**os.environ, "AIM_DATA_DIR": raw},
            cwd=ROOT,
            stdout=subprocess.PIPE,
        ) as child:
            process = psutil.Process(child.pid)
            while child.poll() is None:
                try:
                    # Windows venv may first launch a small forwarding process.
                    # Measure the worker, not the 4 MiB shim.
                    for p in [process, *process.children(recursive=True)]:
                        memory = p.memory_info()
                        peak = max(peak, memory.rss, getattr(memory, "peak_wset", 0))
                except psutil.NoSuchProcess:
                    break
                time.sleep(0.04)
            output = child.communicate()[0]
            if child.returncode:
                raise SystemExit(child.returncode)
        print(json.dumps({**json.loads(output), "peak_RSS_MiB": round(peak / 1024**2, 1)}, indent=2))


if __name__ == "__main__":
    if "--worker" in sys.argv:
        baseline()
    else:
        run()
