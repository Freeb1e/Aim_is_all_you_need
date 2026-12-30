"""End-to-end tests against a disposable local library and the production bundle."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from aim import storage
from aim.ambient import VOLUME
from aim.config import DATA, MESH, ROOT, SAMPLES, folder


def run():
    storage.initialize()
    sample = next(
        (m for m in storage.library() if m["filename"] == "spirit-vs-mouz-m2-mirage.dem"),
        None,
    )
    if not sample:
        raise SystemExit("Run python -m aim.cli --samples before testing")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("Node.js 22 required")
    web = ROOT / "web"
    if "--no-build" not in sys.argv:
        subprocess.run([npm, "run", "build"], cwd=web, check=True)
    with tempfile.TemporaryDirectory(prefix="browser-", dir=DATA) as raw:
        tmp = Path(raw)
        mesh = tmp / MESH.relative_to(DATA)
        mesh.parent.mkdir(parents=True)
        shutil.copyfile(MESH, mesh)
        if VOLUME.is_file():
            shutil.copyfile(VOLUME, tmp / VOLUME.relative_to(DATA))
        src = folder(sample["id"])
        dst = tmp / src.relative_to(DATA)
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns("reports"))
        env = {**os.environ, "AIM_DATA_DIR": raw, "AIM_ISOLATED": "1", "AIM_SAMPLE_DIR": str(SAMPLES)}
        script = (
            "import sys;from aim import storage as st;st.initialize();"
            "st.register(sys.argv[1], 'sample', 'hltv', 'Spirit vs MOUZ')"
        )
        py = sys.executable
        subprocess.run([py, "-c", script, sample["id"]], cwd=ROOT, env=env, check=True)
        subprocess.run(
            [py, "-m", "aim.cli", "--player", "donk", "--aspect", "both"], cwd=ROOT, env=env, check=True
        )
        start_cmd = [py, "-m", "aim.launch", "--no-browser", "--port", "18865"]
        svc = subprocess.Popen(start_cmd, env=env, cwd=ROOT)
        try:
            from aim.config import read_json

            state = tmp / "running.json"
            until = time.monotonic() + 15
            while not state.is_file():
                if svc.poll() is not None or time.monotonic() > until:
                    raise RuntimeError("test service failed to start")
                time.sleep(0.15)
            env["AIM_WEB_URL"] = "http://127.0.0.1:" + str(read_json(state)["port"])
            return subprocess.call([npm, "test"], cwd=web, env=env)
        finally:
            if svc.poll() is None:
                subprocess.run([py, "-m", "aim.launch", "--stop"], cwd=ROOT, env=env, timeout=15)
                svc.wait(timeout=30)


if __name__ == "__main__":
    sys.exit(run())
