"""An analysis is immutable for a given match, player, aspect, revision and algorithm."""

from __future__ import annotations

import time
from collections import defaultdict

import numpy as np

from . import storage
from .config import ANALYSIS, ASPECTS, UserError, clean_id, folder, read_json, write_json
from .events import apply_reviews, attribute_shots, detect
from .global_metrics import mean_path, rollup, sprays, stability
from .metrics import evaluate
from .pipeline import prepare_rounds
from .shake import analyze_group
from .sight import get_sights
from .timeline import Tape


def check_query(meta, pid, aspect):
    if not any(p["id"] == pid for p in meta["players"]):
        raise UserError("这名玩家没有参加这场比赛")
    if aspect not in ASPECTS:
        raise UserError("支持 16:9 原生和 4:3 拉伸两种画幅")


def report_path(mid, pid, aspect):
    if aspect not in ASPECTS:
        raise UserError("画幅无效")
    return folder(mid) / "reports" / f"{clean_id(pid)}-{aspect.replace(':', 'x')}-{ANALYSIS}.json"


def cached_report(mid, pid, aspect, ignore_map=False):
    dest = report_path(mid, pid, aspect)
    if not dest.is_file():
        return None
    doc = read_json(dest)
    if doc["revision"] != storage.session(mid, pid, aspect)[0]:
        return None
    if ignore_map:
        # read_json returns a fresh object. Keep the on-disk baseline and risk flags intact.
        doc["ignoreMap"] = True
        for duel in doc["duels"]:
            if duel["estimate"]:
                duel["timed"] = True
        doc["summary"] = rollup(doc["duels"], doc["groups"], doc["windows"], doc["rounds"])
    return doc


def analyze_round(tape, pid, aspect, reviews):
    actor = tape.players[pid]
    sights = get_sights(tape, actor, aspect == "16:9")
    assigned, unsure = attribute_shots(tape, actor, sights)
    segments = detect(tape, actor, sights, assigned)
    segments = apply_reviews(tape, segments, reviews, actor, sights, assigned)
    nearby = np.zeros(tape.n, np.uint8)
    for s in sights.values():
        nearby += s.clean
    previous = {}
    last = None
    for s in actor.shots:
        previous[s["id"]] = last
        if s["id"] in assigned:
            last = (assigned[s["id"]], tape.index(s["tick"]))
    duels = [evaluate(tape, actor, seg, sights, assigned, unsure, nearby, previous) for seg in segments]
    windows, summary = stability(tape, actor, sights)
    groups = sprays(tape, actor, sights, assigned, unsure)
    for group in groups:
        group["shake"] = analyze_group(tape, actor, sights, group)
    summary.update(
        contacts=len(duels),
        kills=sum(d["pid"] == pid and d["target"] in sights for d in actor.deaths),
        deaths=sum(d["target"] == pid for d in actor.deaths),
        won=tape.round["winner"] == summary["side"],
    )
    return duels, windows, groups, summary


def analyze(mid, pid, aspect, *, progress=lambda n, s: None, force=False):
    query = pid, aspect
    return analyze_many(mid, [query], progress=progress, force=force)[query]


def analyze_many(mid, queries, *, progress=lambda n, s: None, force=False):
    """Share each round's tracks across uncached player/aspect combinations."""
    meta = storage.metadata(mid)
    reports, pending = {}, {}
    for query in dict.fromkeys(queries):
        check_query(meta, *query)
        cache = None if force else cached_report(mid, *query)
        if cache:
            reports[query] = cache
        else:
            rev, reviews = storage.session(mid, *query)
            pending[query] = rev, reviews, []
    if not pending:
        progress(1, "已读取分析缓存")
        return reports

    t0 = time.perf_counter()
    rounds = meta["rounds"]
    for i, tape in enumerate(prepare_rounds(lambda r: Tape(meta, r["number"]), rounds)):
        progress(
            (i + 0.2) / len(rounds) * 0.95,
            f"分析视线与交火 · 第 {tape.number} / {len(rounds)} 回合",
        )
        for (pid, aspect), (_, reviews, parts) in pending.items():
            if pid in tape.players:
                parts.append(analyze_round(tape, pid, aspect, reviews))
    progress(0.96, "汇总全场统计")
    for query, (rev, _, parts) in pending.items():
        reports[query] = _finish(mid, *query, rev, parts, t0)
    progress(1, "分析完成")
    return reports


def _finish(mid, pid, aspect, rev, parts, t0):
    duels, windows, groups, summaries = [], [], [], []
    for d, w, g, s in parts:
        duels.extend(d)
        windows.extend(w)
        groups.extend(g)
        summaries.append(s)
    roll = rollup(duels, groups, windows, summaries)
    by_gun = defaultdict(list)
    for g in groups:
        if g["count"] >= 5:
            by_gun[g["weapon"]].append(g)
    mean = {
        gun: {key: mean_path(gs, key) for key in ("view", "fire", "aim", "impact")}
        for gun, gs in by_gun.items()
    }
    report = dict(
        mid=mid,
        pid=pid,
        aspect=aspect,
        algorithm=ANALYSIS,
        revision=rev,
        summary=roll,
        duels=duels,
        groups=groups,
        windows=windows,
        rounds=summaries,
        mean=mean,
        seconds=round(time.perf_counter() - t0, 3),
    )
    if storage.session(mid, pid, aspect)[0] != rev:
        raise UserError("分析期间标注已更新，请重新分析")
    write_json(report_path(mid, pid, aspect), report)
    return report
