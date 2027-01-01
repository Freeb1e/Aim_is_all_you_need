"""Scheduling and per-round processing without touching the user's catalog."""

import threading
from types import SimpleNamespace

import pandas as pd
import pytest

from aim import config, ingest, jobs, report
from aim.pipeline import prepare_rounds


@pytest.fixture
def queue(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs, "DATA", tmp_path)
    monkeypatch.setattr(config, "DATA", tmp_path)
    monkeypatch.setattr(jobs.os, "process_cpu_count", lambda: 8)
    monkeypatch.delenv("AIM_WORKERS", raising=False)
    monkeypatch.setattr(jobs.psutil, "virtual_memory", lambda: SimpleNamespace(available=8 * 1024**3))
    started = {}

    class Child:
        def __init__(self, command, **kwargs):
            self.path = tmp_path / "jobs" / command[-1]
            self.finished = threading.Event()
            started.setdefault(command[-1], threading.Event()).set()

        def poll(self):
            return 0 if self.finished.is_set() else None

        def terminate(self):
            self.finished.set()

        def wait(self):
            assert self.finished.wait(10)
            config.write_json(self.path / "result.json", {"mid": "done"})
            return 0

    monkeypatch.setattr(jobs.subprocess, "Popen", Child)
    q = jobs.Jobs()

    def child(jid):
        assert started.setdefault(jid, threading.Event()).wait(5)
        with q.lock:
            return q.processes[jid]

    yield q, child
    q.close()


def test_parallel_import_keeps_copies_in_order_and_skips_cancelled(queue):
    q, child = queue
    first = q.submit(dict(kind="import", size=3000, directory="PRODEMO"))["id"]
    copy = q.submit(dict(kind="import", size=3000, directory="PLAYERDEMO"))["id"]
    other = q.submit(dict(kind="import", size=4096))["id"]
    cancelled = q.submit(dict(kind="import", size=8192))["id"]
    assert child(first) is not child(other)
    assert q.status(copy)["state"] == "pending"
    q.cancel(cancelled)
    child(first).finished.set()
    assert child(copy)
    assert q.status(first)["state"] == "done"
    assert q.status(cancelled)["state"] == "cancelled"
    assert cancelled not in q.pending


def test_analysis_excludes_concurrent_writes_per_report(queue):
    q, child = queue
    args = dict(kind="analyze", mid="a", pid="1", aspect="16:9", force=False)
    first = q.submit(args)["id"]
    assert q.submit(args)["id"] == first
    edited = q.submit(dict(args, revision=3, force=True))["id"]
    other = q.submit(dict(args, pid="2"))["id"]
    assert child(first) is not child(other)
    assert q.status(edited)["state"] == "pending"
    q.cancel(first)
    assert child(edited)
    assert q.status(first)["state"] == "cancelled"


def test_background_reserves_each_report_and_yields_to_interactive_work(queue):
    q, child = queue
    job = q.submit_background("a", [("1", "16:9"), ("2", "4:3")])
    assert q.submit_background("b", [("4", "16:9")]) is None
    conflicting = q.submit(dict(kind="analyze", mid="a", pid="2", aspect="4:3"))["id"]
    other = q.submit(dict(kind="analyze", mid="a", pid="2", aspect="16:9"))["id"]
    assert child(other)
    assert q.status(conflicting)["state"] == "pending"
    child(job["id"]).finished.set()
    assert child(conflicting)
    assert q.submit_background("b", [("4", "16:9")]) is None


def test_memory_pressure_keeps_imports_serial(queue, monkeypatch):
    q, child = queue
    monkeypatch.setattr(jobs.psutil, "virtual_memory", lambda: SimpleNamespace(available=2 * 1024**3))
    first = q.submit(dict(kind="import", size=3000))["id"]
    second = q.submit(dict(kind="import", size=4000))["id"]
    assert child(first)
    assert second in q.pending
    child(first).finished.set()
    assert child(second)
    assert q.status(first)["state"] == "done"


def test_serial_override(monkeypatch):
    monkeypatch.setenv("AIM_WORKERS", "1")
    q = jobs.Jobs()
    assert q.parallelism == 1
    q.close()


@pytest.mark.parametrize("dtype", ["object", "string[pyarrow]"])
def test_name_ties_preserve_first_nonempty_value(dtype):
    series = pd.Series(["", None, "乙", "", "甲", "甲", "乙", ""], dtype=dtype)
    assert ingest.frequent_name(series) == "乙"
    assert ingest.frequent_name(series[:2], "fallback") == "fallback"
    assert ingest.frequent_name(series[:0]) == ""


def test_pipeline_propagates_failures_in_round_order():
    def prepare(number):
        if number == 2:
            raise config.UserError("bad round")
        return number

    prepared = prepare_rounds(prepare, [1, 2, 3])
    assert next(prepared) == 1
    with pytest.raises(config.UserError, match="bad round"):
        next(prepared)


def test_batch_reuses_rounds_but_separates_cache_and_revisions(monkeypatch):
    meta = dict(players=[dict(id="1"), dict(id="2")], rounds=[dict(number=i) for i in (1, 2)])
    monkeypatch.setattr(report.storage, "metadata", lambda mid: meta)
    monkeypatch.setattr(report.storage, "session", lambda mid, pid, aspect: (int(pid), {"pid": pid}))
    monkeypatch.setattr(
        report, "cached_report", lambda mid, pid, aspect: {"hit": True} if aspect == "4:3" else None
    )
    loaded = []
    written = []

    def tape(meta, number):
        loaded.append(number)
        return SimpleNamespace(number=number, players={"1", "2"})

    def analyze_round(tape, pid, aspect, reviews):
        assert reviews["pid"] == pid
        return [], [], [], {"number": tape.number}

    monkeypatch.setattr(report, "Tape", tape)
    monkeypatch.setattr(report, "analyze_round", analyze_round)
    monkeypatch.setattr(report, "rollup", lambda *args: {})
    monkeypatch.setattr(report, "write_json", lambda path, doc: written.append(doc))
    keys = [("1", "16:9"), ("1", "4:3"), ("2", "16:9")]
    docs = report.analyze_many("a", keys)
    assert loaded == [1, 2]
    assert docs[keys[1]] == {"hit": True}
    assert [(doc["pid"], doc["revision"]) for doc in written] == [("1", 1), ("2", 2)]
    assert all(doc["rounds"] == meta["rounds"] for doc in written)
