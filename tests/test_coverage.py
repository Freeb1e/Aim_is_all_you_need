"""Status scans must be read-only and distinguish imported demos from valid reports."""

import pytest

from aim import config, coverage, storage
from aim.report import report_path


@pytest.fixture(autouse=True)
def library(tmp_path, monkeypatch):
    for module in (config, storage):
        monkeypatch.setattr(module, "DATA", tmp_path)
    monkeypatch.setattr(config, "DEMO_ROOT", tmp_path)
    storage.initialize()
    yield
    coverage._identity.cache_clear()


def register(mid, digest, fixture=None):
    meta = dict(id=mid, players=[dict(id="alice"), dict(id="bob")], fixture=fixture)
    config.write_json(config.folder(mid) / "meta.json", meta)
    storage.register(mid, f"sha256:{digest}", "hltv", mid)


def save(mid, pid, aspect, **overrides):
    doc = dict(
        mid=mid,
        pid=pid,
        aspect=aspect,
        revision=0,
        algorithm=config.ANALYSIS,
        summary={},
        duels=[],
        groups=[],
        windows=[],
        rounds=[],
    )
    path = report_path(mid, pid, aspect)
    config.write_json(path, {**doc, **overrides})
    return path


def test_coverage_uses_catalog_then_fixture_and_never_creates_reports(tmp_path):
    fixture = dict(eventId="3", event="Spring")
    register("csv", "a" * 64, fixture)
    register("directory", "b" * 64, fixture)
    register("unknown", "c" * 64)
    register("archived", "d" * 64)
    storage.change_library_state(["archived"], "archive")
    catalog = tmp_path / "PRODEMO" / "demos.csv"
    catalog.parent.mkdir(exist_ok=True)
    catalog.write_text(
        "赛事 ID,赛事,比赛 ID,北京时间,地图统计 ID,图序,分段,本图总段数,SHA-256\n"
        f"7,Cup,8,2026-07-01T16:30:00Z,9,1,1,1,{'a' * 64}\n",
        encoding="utf-8-sig",
    )
    save("csv", "bob", "4:3")
    save("csv", "alice", "16:9")
    save("archived", "bob", "4:3")
    empty = {"16:9": [], "4:3": []}
    assert coverage.coverage() == {
        "csv": dict(eventId="7", event="Cup", ready={"16:9": ["alice"], "4:3": ["bob"]}),
        "directory": dict(**fixture, ready=empty),
        "unknown": dict(eventId=None, event=None, ready=empty),
    }
    assert not (config.folder("unknown") / "reports").exists()


def test_only_current_intact_reports_are_ready():
    queries = [("alice", "16:9"), ("bob", "4:3")]
    save("one", "alice", "16:9").write_bytes(b"{")
    save("one", "bob", "4:3", groups=None)
    other = save("two", "bob", "4:3")
    config.write_json(report_path("two", "alice", "16:9"), config.read_json(other))
    save("three", "alice", "16:9", algorithm=config.ANALYSIS - 1)
    save("three", "bob", "4:3", revision=1)
    assert coverage.ready_by_match(dict.fromkeys(["one", "two", "three"], queries)) == {
        "one": set(),
        "two": {("bob", "4:3")},
        "three": set(),
    }


def test_cached_header_tracks_replacement_removal_and_review(monkeypatch):
    path = save("m", "alice", "16:9")
    query = ("alice", "16:9")
    reads = []
    read_json = config.read_json

    def read(file):
        reads.append(file)
        return read_json(file)

    monkeypatch.setattr(config, "read_json", read)
    assert coverage.ready_keys("m", [query]) == {query}
    storage.change_review("m", "alice", "4:3", "1", {}, 0)
    assert coverage.ready_keys("m", [query]) == {query}
    storage.change_review("m", "alice", "16:9", "1", {}, 0)
    assert coverage.ready_keys("m", [query]) == set()
    assert reads == [path]
    save("m", "alice", "16:9", revision=1, summary={"contacts": 0})
    assert coverage.ready_keys("m", [query]) == {query}
    assert reads == [path, path]
    path.unlink()
    assert not coverage.ready_keys("m", [query])
