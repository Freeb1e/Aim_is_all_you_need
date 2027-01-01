"""Bounded background jobs, cancelable even during a native parser call.

Set AIM_WORKERS=1 before starting the server to run one job at a time.
The native parser and round preparation can still use multiple threads.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import psutil

from .config import DATA, ROOT, UserError, folder, read_json, write_json

MIB = 1024**2


def job_keys(args):
    if args["kind"] == "import":
        # Identical recordings always have equal sizes. Keep their original
        # submission order across uploads, samples and folder imports.
        return {("import", args["size"])}
    if args["kind"] == "precompute":
        return {("analyze", args["mid"], pid, aspect) for pid, aspect in args["queries"]}
    return {("analyze", args["mid"], args["pid"], args["aspect"])}


def memory_budget(args):
    # Reserve for the parser's peak, even when a new process hasn't allocated
    # anything yet. Size is a heuristic; the decompressed tick count varies.
    if args["kind"] == "import":
        return max(1152 * MIB, 512 * MIB + 5 * args["size"])
    return 512 * MIB


def discard_partial(mid):
    # Only remove our generated intermediate files inside the job-owned match directory.
    base = folder(mid).resolve()
    if base.parent != (DATA / "matches").resolve() or not base.is_dir() or (base / "meta.json").exists():
        return
    for path in base.iterdir():
        if path.is_file() and path.suffix in (".json", ".parquet", ".tmp"):
            path.unlink(missing_ok=True)
    if not any(base.iterdir()):
        base.rmdir()


class Jobs:
    def __init__(self):
        parallel = (os.process_cpu_count() or 1) >= 4 and os.getenv("AIM_WORKERS") != "1"
        self.parallelism = 2 if parallel else 1
        self.pool = ThreadPoolExecutor(max_workers=self.parallelism, thread_name_prefix="aim_job")
        self.lock = threading.RLock()
        self.jobs = {}
        self.processes = {}
        self.pending = []
        self.active = {}
        self.closed = False

    def _dispatch(self):
        # Called with the lock held. Keep ownership until the child actually
        # exits, even after the user has requested cancellation.
        for jid in self.pending.copy():
            if self.closed or len(self.active) >= self.parallelism:
                return
            args = self.jobs[jid]["args"]
            keys = job_keys(args)
            if any(keys & busy for busy in self.active.values()):
                continue
            if self.active:
                reserved = sum(memory_budget(self.jobs[k]["args"]) for k in self.active)
                if psutil.virtual_memory().available < reserved + memory_budget(args) + 1024 * MIB:
                    continue
            self.pending.remove(jid)
            self.active[jid] = keys
            self.pool.submit(self._run, jid)

    def submit_background(self, mid, queries):
        # Don't create a backlog in front of interactive requests. Hold the
        # same lock as submit() so two call sites can't both claim idle time.
        with self.lock:
            if self.closed or self.pending or self.active or psutil.virtual_memory().available < 1536 * MIB:
                return None
            return self.submit(dict(kind="precompute", mid=mid, queries=queries))

    def submit(self, args, jid=None):
        with self.lock:
            if self.closed:
                raise UserError("本地服务正在关闭")
            if args["kind"] == "analyze":
                for j in self.jobs.values():
                    if j["state"] in ("pending", "working") and j["args"] == args:
                        return self.status(j["id"])
            jid = jid or uuid.uuid4().hex
            if args["kind"] == "import":
                args["mid"] = uuid.uuid4().hex[:16]
            job = dict(
                id=jid,
                kind=args["kind"],
                state="pending",
                args=args,
                mid=None,
                message="正在排队",
                fraction=0,
            )
            write_json(DATA / "jobs" / jid / "request.json", args)
            self.jobs[jid] = job
            self.pending.append(jid)
            self._dispatch()
            return self.status(jid)

    def _run(self, jid):
        work = DATA / "jobs" / jid
        job = self.jobs[jid]
        try:
            with (work / "worker.log").open("wb") as log:
                with self.lock:
                    if job["state"] == "cancelled":
                        return
                    job.update(state="working", message="启动本地分析进程", fraction=0.01)
                    flags = 0
                    if os.name == "nt":
                        flags = subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS
                    proc = subprocess.Popen(
                        [sys.executable, "-m", "aim.worker", jid],
                        cwd=ROOT,
                        stdout=log,
                        stderr=log,
                        stdin=subprocess.DEVNULL,
                        creationflags=flags,
                    )
                    self.processes[jid] = proc
                code = proc.wait()
            with self.lock:
                if job["state"] == "cancelled":
                    return
                if code or not (work / "result.json").exists():
                    job.update(state="error", message="解析进程意外中止，请检查文件完整性或可用内存")
                    return
                result = read_json(work / "result.json")
                if "error" in result:
                    job.update(state="error", message=result["error"])
                else:
                    job.update(state="done", fraction=1, mid=result["mid"], message="完成")
                    if job["kind"] == "import":
                        job["duplicate"] = result.get("duplicate", False)
                        if job["duplicate"]:
                            job["message"] = "已跳过重复录像"
        except (OSError, ValueError) as e:
            with self.lock:
                job.update(state="error", message=f"无法启动任务或写入目录 · {e}")
        finally:
            try:
                if job["kind"] == "import":
                    (DATA / "incoming" / (jid + ".dem")).unlink(missing_ok=True)
                    if job["state"] != "done":
                        discard_partial(job["args"]["mid"])
            finally:
                with self.lock:
                    self.processes.pop(jid, None)
                    del self.active[jid]
                    self._dispatch()

    def status(self, jid):
        with self.lock:
            if jid not in self.jobs:
                raise UserError("找不到任务，服务可能已重启")
            job = self.jobs[jid]
            if job["state"] == "working":
                path = DATA / "jobs" / jid / "progress.json"
                if path.is_file():
                    try:
                        job.update(read_json(path))
                    except OSError:
                        pass
            return {k: v for k, v in job.items() if k != "args"}

    def cancel(self, jid):
        with self.lock:
            if jid not in self.jobs:
                raise UserError("该任务不存在")
            job = self.jobs[jid]
            if job["state"] in ("working", "pending"):
                proc = self.processes.get(jid)
                if proc is not None and proc.poll() is not None:
                    return self.status(jid)
                job.update(state="cancelled", message="已取消")
                if jid in self.pending:
                    self.pending.remove(jid)
                    # A queued upload never reaches _run's cleanup block.
                    if job["kind"] == "import":
                        (DATA / "incoming" / (jid + ".dem")).unlink(missing_ok=True)
                if proc:
                    proc.terminate()
            return self.status(jid)

    def close(self):
        with self.lock:
            self.closed = True
            for jid in list(self.jobs):
                self.cancel(jid)
        self.pool.shutdown(wait=True)


jobs = Jobs()
