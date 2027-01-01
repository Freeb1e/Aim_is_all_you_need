"""Exercise persistent report batches against synthetic recordings and controlled workers."""

import threading
import time
from queue import Queue

import pytest

from aim import analysis_queue, config, storage


class Workers:
    def __init__(self):
        self.busy = False
        self.attempted = threading.Event()
        self.started = Queue()
        self.work = {}
        self.cancelled = []
        self.ready = {"a": set(), "b": set()}

    def submit_background(self, mid, queries):
        self.attempted.set()
        if self.busy:
            return None
        jid = str(len(self.work) + 1)
        keys = [tuple(key) for key in queries]
        self.work[jid] = (mid, keys, "working")
        self.started.put((jid, mid, keys))
        return {"id": jid}

    def status(self, jid):
        mid, _, state = self.work[jid]
        message = "分析失败" if state == "error" else state
        return dict(id=jid, mid=mid, state=state, fraction=0.5, message=message)

    def finish(self, jid, state="done"):
        mid, keys, _ = self.work[jid]
        if state == "done":
            self.ready[mid].update(keys)
        self.work[jid] = mid, keys, state

    def cancel(self, jid):
        self.cancelled.append(jid)
        self.finish(jid, "cancelled")
        return self.status(jid)


@pytest.fixture
def batch(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA", tmp_path)
    monkeypatch.setattr(config, "DEMO_ROOT", tmp_path)
    monkeypatch.setattr(storage, "DATA", tmp_path)
    storage.initialize()
    workers = Workers()
    for mid in workers.ready:
        players = [dict(id=pid, name="player" + pid) for pid in ("1", "2")]
        config.write_json(config.folder(mid) / "meta.json", dict(id=mid, players=players))
        storage.register(mid, "sha256:" + mid * 64, "hltv", "match " + mid)

    def ready_by_match(queries):
        return {mid: workers.ready[mid].intersection(map(tuple, keys)) for mid, keys in queries.items()}

    monkeypatch.setattr(analysis_queue, "ready_by_match", ready_by_match)
    queue = analysis_queue.AnalysisQueue(workers)
    queue.start()
    try:
        yield queue, workers
    finally:
        queue.close()


def wait_done(queue):
    # Wait for the scheduler's actual state change, independently of its polling interval.
    deadline = time.monotonic() + 10
    while (status := queue.status())["state"] != "done":
        assert time.monotonic() < deadline, status
        time.sleep(0.01)
    return status


def test_batch_groups_only_missing_player_aspect_pairs(batch):
    queue, workers = batch
    workers.ready["a"].add(("1", "16:9"))
    targets = [dict(mid="a", pids=["1", "2", "2"]), dict(mid="a", pids=["1"])]
    info = queue.submit("赛事", targets, ["16:9", "4:3"], "now")
    assert info["total"] == 3
    jid, mid, keys = workers.started.get(timeout=5)
    assert mid == "a"
    assert sorted(keys) == [("1", "4:3"), ("2", "16:9"), ("2", "4:3")]
    workers.finish(jid)
    assert wait_done(queue)["done"] == 3
    assert len(workers.work) == 1


def test_batch_validates_whole_selection_before_launch(batch):
    queue, workers = batch
    with pytest.raises(config.UserError):
        queue.submit("选手", [dict(mid="a", pids=["1"]), dict(mid="b", pids=["9"])], ["16:9"], "now")
    assert queue.status()["state"] == "empty"
    assert not workers.attempted.is_set()


def test_paused_batch_survives_restart_while_foreground_is_busy(batch):
    queue, workers = batch
    workers.busy = True
    info = queue.submit("选手", [dict(mid="a", pids=["1"])], ["16:9"], "now")
    assert workers.attempted.wait(5)
    assert queue.control("pause", info["id"])["state"] == "paused"
    queue.close()
    workers.busy = False
    restored = analysis_queue.AnalysisQueue(workers)
    restored.start()
    try:
        status = restored.status()
        assert status["state"] == "paused" and status["id"] == info["id"]
        assert workers.started.empty()
        restored.control("resume", info["id"])
        jid, mid, keys = workers.started.get(timeout=5)
        assert (mid, keys) == ("a", [("1", "16:9")])
        workers.finish(jid)
        assert wait_done(restored)["done"] == 1
        assert workers.cancelled == []
    finally:
        restored.close()


def test_cancel_only_owns_current_batch_worker(batch):
    queue, workers = batch
    targets = [dict(mid=mid, pids=["1"]) for mid in ("a", "b")]
    info = queue.submit("战队", targets, ["16:9"], "now")
    jid, _, _ = workers.started.get(timeout=5)
    with pytest.raises(config.UserError):
        queue.submit("其他任务", targets, ["4:3"], "now")
    with pytest.raises(config.UserError):
        queue.control("cancel", "wrongbatch")
    assert workers.cancelled == []
    assert queue.control("cancel", info["id"])["state"] == "cancelled"
    assert workers.cancelled == [jid]
    assert workers.started.empty()


def test_error_continues_then_retries_only_failed_work(batch):
    queue, workers = batch
    targets = [dict(mid=mid, pids=["1"]) for mid in ("a", "b")]
    queue.submit("战队", targets, ["4:3"], "now")
    first, failed_mid, keys = workers.started.get(timeout=5)
    workers.finish(first, "error")
    second, other_mid, _ = workers.started.get(timeout=5)
    assert other_mid != failed_mid
    workers.finish(second)
    status = wait_done(queue)
    assert status["failed"] == 1 and status["done"] == 1
    assert status["failures"]
    queue.control("retry", status["id"])
    retry, mid, retried = workers.started.get(timeout=5)
    assert (mid, retried) == (failed_mid, keys)
    workers.finish(retry)
    assert wait_done(queue)["failed"] == 0
    assert len(workers.work) == 3


def test_idle_waits_for_cpu_and_can_switch_to_now(batch, monkeypatch):
    queue, workers = batch
    checked = threading.Event()

    def busy(interval):
        checked.set()
        return 80

    monkeypatch.setattr(analysis_queue.psutil, "cpu_percent", busy)
    info = queue.submit("选手", [dict(mid="a", pids=["1"])], ["16:9"], "idle")
    assert checked.wait(5)
    assert "CPU" in queue.status()["message"]
    assert not workers.attempted.is_set()
    queue.control("now", info["id"])
    jid, _, _ = workers.started.get(timeout=5)
    workers.finish(jid)
    assert wait_done(queue)["done"] == 1


def test_failed_match_only_retries_its_remaining_reports(batch):
    queue, workers = batch
    queue.submit("赛事", [dict(mid="a", pids=["1", "2"])], ["16:9"], "now")
    jid, mid, keys = workers.started.get(timeout=5)
    workers.ready[mid].add(keys[0])
    workers.finish(jid, "error")
    status = wait_done(queue)
    assert status["done"] == status["failed"] == 1
    queue.control("retry", status["id"])
    jid, _, retried = workers.started.get(timeout=5)
    assert retried == keys[1:]
    workers.finish(jid)
    assert wait_done(queue)["done"] == 2
