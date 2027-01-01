"""One durable, low-priority batch of reports for the local server."""

from __future__ import annotations

import logging
import threading
import uuid

import psutil

from . import config, storage
from .config import UserError
from .coverage import ready_by_match


def plan(targets, aspects):
    if not aspects or not set(aspects) <= set(config.ASPECTS):
        raise UserError("请选择有效的报告画幅")
    requested, labels = {}, {}
    for item in targets:
        mid = config.clean_id(item["mid"])
        pairs = requested.setdefault(mid, {})
        for pid in item["pids"]:
            for aspect in aspects:
                pairs[config.clean_id(pid), aspect] = None
    for mid, pairs in requested.items():
        meta = storage.metadata(mid)
        if meta["archived"]:
            raise UserError("比赛已归档，请刷新比赛库")
        roster = {p["id"] for p in meta["players"]}
        if any(pid not in roster for pid, _ in pairs):
            raise UserError("所选玩家没有参加该场比赛")
        labels[mid] = meta["label"]
    ready = ready_by_match(requested)
    items = []
    for mid, pairs in requested.items():
        missing = [pair for pair in pairs if pair not in ready[mid]]
        if missing:
            items.append(dict(mid=mid, label=labels[mid], queries=missing))
    return items


class AnalysisQueue:
    def __init__(self, jobs):
        self.jobs = jobs
        self.path = config.DATA / "analysis-queue.json"
        self.condition = threading.Condition()
        self.closed = False
        self.thread = threading.Thread(target=self._run, name="aim_background", daemon=True)
        self.batch = None
        self.jid = None
        self.message = ""

    def start(self):
        if self.path.exists():
            try:
                data = config.read_json(self.path)
                if data.get("version") == 1:
                    self.batch = data
            except (OSError, ValueError, AttributeError):
                logging.exception("Cannot read background analysis queue")
        self.thread.start()

    def close(self):
        with self.condition:
            self.closed = True
            self.condition.notify_all()
        self.thread.join()
        # Jobs.close stops the worker. The current match remains at the
        # front of the saved plan and will recheck its cache on restart.

    def _save(self):
        config.write_json(self.path, self.batch)
        self.condition.notify_all()

    def submit(self, name, targets, aspects, mode):
        items = plan(targets, aspects)
        with self.condition:
            if self.batch and self.batch["state"] in ("running", "paused"):
                raise UserError("已有后台任务，请先完成或取消当前任务")
            if not items:
                raise UserError("所选报告均已生成，请刷新查看")
            self.batch = dict(
                version=1,
                id=uuid.uuid4().hex,
                name=name,
                mode=mode,
                state="running",
                items=items,
                failures=[],
                total=sum(len(item["queries"]) for item in items),
                done=0,
            )
            self.message = "等待调度"
            self._save()
            return self.status()

    def control(self, action, run_id):
        with self.condition:
            b = self.batch
            if not b or run_id != b["id"]:
                raise UserError("任务已变化，请刷新控制板")
            if action == "retry" and b["state"] == "done" and b["failures"]:
                b.update(items=b["failures"], failures=[], state="running")
            elif b["state"] not in ("running", "paused"):
                raise UserError("当前任务已结束")
            elif action == "pause":
                b["state"] = "paused"
            elif action == "resume":
                b["state"] = "running"
            elif action == "cancel":
                if self.jid:
                    job = self.jobs.cancel(self.jid)
                    if job["state"] == "done":
                        b["done"] += len(b["items"][0]["queries"])
                    self.jid = None
                b.update(state="cancelled", items=[])
            elif action in ("now", "idle"):
                b["mode"] = action
            else:
                raise UserError("未知的队列操作")
            self.message = ""
            self._save()
            return self.status()

    def status(self):
        with self.condition:
            b = self.batch
            if not b:
                return dict(
                    id="",
                    state="empty",
                    name="",
                    mode="idle",
                    total=0,
                    done=0,
                    failed=0,
                    failures=[],
                    current=None,
                    message="",
                )
            failures = [
                dict(mid=f["mid"], label=f["label"], count=len(f["queries"]), reason=f["reason"])
                for f in b["failures"]
            ]
            current = None
            if self.jid:
                job = self.jobs.status(self.jid)
                item = b["items"][0]
                current = dict(
                    mid=item["mid"],
                    label=item["label"],
                    count=len(item["queries"]),
                    fraction=job["fraction"],
                    message=job["message"],
                )
            return dict(
                id=b["id"],
                name=b["name"],
                mode=b["mode"],
                state=b["state"],
                total=b["total"],
                done=b["done"],
                failed=sum(f["count"] for f in failures),
                failures=failures,
                current=current,
                message=self.message,
            )

    def _tick(self):
        b = self.batch
        if self.jid:
            job = self.jobs.status(self.jid)
            if job["state"] in ("pending", "working"):
                return 0.5
            self.jid = None
            item = b["items"].pop(0)
            b["done"] += len(item["queries"])
            if job["state"] != "done":
                # A worker may finish writing some reports before e.g. a
                # concurrent review invalidates another player's revision.
                mid = item["mid"]
                queries = [tuple(pair) for pair in item["queries"]]
                ready = ready_by_match({mid: queries})[mid]
                missing = [pair for pair in queries if pair not in ready]
                if missing:
                    b["done"] -= len(missing)
                    b["failures"].append(dict(item, queries=missing, reason=job["message"]))
            if not b["items"]:
                b["state"] = "done"
            self._save()
        if not b or b["state"] != "running":
            return None
        if b["mode"] == "idle" and psutil.cpu_percent(interval=0.15) >= 50:
            self.message = "等待 CPU 占用降至 50% 以下"
            return 3
        item = b["items"][0]
        job = self.jobs.submit_background(item["mid"], item["queries"])
        if not job:
            self.message = "等待前台任务结束或内存释放"
            return 1
        self.jid = job["id"]
        self.message = ""
        return 0.5

    def _run(self):
        with self.condition:
            while not self.closed:
                try:
                    delay = self._tick()
                except Exception:
                    logging.exception("Background analysis interrupted")
                    self.message = "后台调度出错，请查看服务日志后继续"
                    if self.batch:
                        self.batch["state"] = "paused"
                    delay = None
                self.condition.wait(delay)
