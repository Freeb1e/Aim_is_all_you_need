"""A separate, frozen validation set. Audit labels never modify the reports."""

from __future__ import annotations

import random
import threading
from collections import Counter
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel, Field

from . import storage
from .config import ANALYSIS, DATA, UserError, read_json, write_json
from .metrics import MODES
from .report import cached_report

ROOT = DATA / "audit" / f"v{ANALYSIS}-16x9"
LOCK = threading.Lock()
router = APIRouter(prefix="/api/audit")


def stratify(d):
    if d["mode"] == "holdFlick":
        return "holdFlick"
    if d["outcome"] == "miss":
        return "miss"
    if d["outcome"] == "death" and not d["shots"]:
        return "unreturned"
    if d["outcome"] == "contact":
        return "contact"
    if d["mode"] in ("hold", "adjust"):
        return "hold"
    if d["mode"] == "flick":
        return "flick"
    return "other"


def hidden(d):
    return {k: d[k] for k in ["id", "start", "end", "target", "mode"]}


def create_deck():
    """Reproducible selection, excluding edited sessions and separating whole rounds."""
    rng = random.Random(42197)
    matches = sorted(storage.library(), key=lambda m: m["filename"])
    pool = []
    continuous = []
    for match in matches:
        eligible = []
        for p in match["players"]:
            doc = cached_report(match["id"], p["id"], "16:9")
            if not doc or any(d["review"] for d in doc["duels"]):
                continue
            for r in doc["rounds"]:
                number = r["round"]
                a = match["rounds"][number - 1]
                info = dict(mid=match["id"], pid=p["id"], round=number, interval=match["interval"])
                episodes = [d for d in doc["duels"] if d["round"] == number]
                eligible.append((info, a, episodes))
        if not eligible:
            continue
        # One round per source file, selected independently of the predictions.
        heldout = rng.choice(eligible)
        if len(continuous) < 3:
            info, row, episodes = heldout
            continuous.append(
                dict(
                    **info,
                    start=row["start"],
                    end=row["end"],
                    focus=row["start"],
                    kind="round",
                    key=[hidden(d) for d in episodes],
                )
            )
        else:
            heldout = None
        for entry in eligible:
            if entry is heldout:
                continue
            info, row, episodes = entry
            for d in episodes:
                focus = d["focus"]
                size = round(3.4 / info["interval"])
                start = max(row["start"], focus - round(1.5 / info["interval"]))
                end = min(row["end"], start + size)
                pool.append(
                    dict(
                        **info,
                        start=start,
                        end=end,
                        focus=focus,
                        kind="case",
                        stratum=stratify(d),
                        key=hidden(d),
                    )
                )
    if not pool:
        raise UserError("请先生成一份未经修改的 16:9 选手报告，再建立复核集")
    rng.shuffle(pool)
    chosen = []
    for tag in ("holdFlick", "miss", "unreturned", "contact", "hold", "flick", "other"):
        chosen.extend([item for item in pool if item["stratum"] == tag][: 8 if tag != "other" else 12])
    taken = {id(item) for item in chosen}
    chosen.extend([item for item in pool if id(item) not in taken][: 60 - len(chosen)])
    rng.shuffle(chosen)
    for i, item in enumerate(chosen + continuous):
        item["id"] = f"C{i + 1:02d}" if i < len(chosen) else f"R{i - len(chosen) + 1:02d}"
    return dict(algorithm=ANALYSIS, aspect="16:9", items=chosen + continuous)


def deck(path: Path | None = None):
    path = path or ROOT / "deck.json"
    if not path.is_file():
        raise UserError("复核集尚未创建")
    return read_json(path)


class Item(BaseModel):
    target: str = Field(max_length=40)
    mode: str = Field(max_length=24, default="unknown")
    start: int | None = None
    end: int | None = None


class Label(BaseModel):
    revision: int = Field(ge=0)
    decision: str = Field(max_length=16)
    entries: list[Item] = Field(default_factory=list, max_length=50)
    note: str = Field(default="", max_length=500)


def labels():
    file = ROOT / "labels.json"
    return read_json(file) if file.is_file() else {}


def check(item, label, meta):
    complete = item["kind"] == "round"
    valid = ("draft", "complete", "unsure") if complete else ("yes", "no", "unsure")
    if label.decision not in valid:
        raise UserError("请选择有效的复核结果")
    if not complete and len(label.entries) != int(label.decision == "yes"):
        raise UserError("每个候选应标记一个主要目标，或选择无法判断")
    side = next(p["squad"] for p in meta["players"] if p["id"] == item["pid"])
    targets = {p["id"] for p in meta["players"] if p["squad"] != side}
    taken = []
    for e in label.entries:
        if e.mode not in MODES or e.target not in targets:
            raise UserError("请检查对手和动作类别")
        if complete:
            if e.start is None or e.end is None or not item["start"] <= e.start <= e.end <= item["end"]:
                raise UserError("请检查交火的起止帧")
            if any(t == e.target and a <= e.end and b >= e.start for t, a, b in taken):
                raise UserError("同一目标的接触区间不能重叠")
            taken.append((e.target, e.start, e.end))


def match_round(predicted, actual, tolerance):
    """Maximum cardinality, one-to-one, same opponent and intersecting time ranges."""

    def eligible(a, p):
        return (
            a["target"] == p["target"] and max(a["start"], p["start"]) <= min(a["end"], p["end"]) + tolerance
        )

    edges = []
    for a in actual:
        candidates = [i for i, p in enumerate(predicted) if eligible(a, p)]
        candidates.sort(key=lambda i: abs(a["start"] - predicted[i]["start"]))
        edges.append(candidates)
    matching = {}

    def place(i, seen):
        for k in edges[i]:
            if k in seen:
                continue
            seen.add(k)
            if k not in matching or place(matching[k], seen):
                matching[k] = i
                return True
        return False

    for i in range(len(actual)):
        place(i, set())
    return matching


def score(dataset, values):
    cases = Counter()
    whole = Counter()
    matrix = {}
    misses = []
    for item in dataset["items"]:
        lab = values.get(item["id"])
        if item["kind"] == "round":
            whole["total"] += 1
            if not lab or lab["decision"] == "draft":
                continue
            if lab["decision"] == "unsure":
                whole["uncertain"] += 1
                continue
            whole["reviewed"] += 1
            actual = lab["entries"]
            pred = item["key"]
            matched = match_round(pred, actual, round(0.125 / item["interval"]))
            whole["tp"] += len(matched)
            whole["fp"] += len(pred) - len(matched)
            whole["fn"] += len(actual) - len(matched)
            for values_in, used, category in [
                (pred, matched, "extra"),
                (actual, set(matched.values()), "missed"),
            ]:
                for i, e in enumerate(values_in):
                    if i not in used:
                        misses.append(
                            dict(item=item["id"], reason=category, tick=e["start"], target=e["target"])
                        )
            continue
        cases["total"] += 1
        if not lab:
            continue
        cases["reviewed"] += 1
        if lab["decision"] == "unsure":
            cases["uncertain"] += 1
            continue
        if lab["decision"] == "no":
            cases["false"] += 1
            misses.append(dict(item=item["id"], reason="false"))
            continue
        cases["true"] += 1
        entry = lab["entries"][0]
        if item["key"]["target"] != entry["target"]:
            cases["other"] += 1
            misses.append(dict(item=item["id"], reason="target"))
            continue
        cases["correct"] += 1
        actual = entry["mode"]
        prediction = item["key"]["mode"]
        matrix.setdefault(actual, Counter())[prediction] += 1
        if actual != "unknown":
            cases["classifiable"] += 1
            cases["agree"] += int(actual == prediction)
            if actual != prediction:
                misses.append(dict(item=item["id"], reason="class", actual=actual, prediction=prediction))
    return dict(
        algorithm=dataset["algorithm"],
        aspect=dataset["aspect"],
        cases=dict(cases),
        rounds=dict(whole),
        confusion=matrix,
        differences=misses,
    )


@router.get("")
def public_deck():
    if not (ROOT / "deck.json").is_file():
        return {"items": [], "labels": {}}
    d = deck()
    return dict(
        algorithm=d["algorithm"],
        aspect=d["aspect"],
        items=[{k: v for k, v in x.items() if k not in ("key", "stratum")} for x in d["items"]],
        labels=labels(),
    )


@router.post("")
def prepare():
    with LOCK:
        if not (ROOT / "deck.json").is_file():
            write_json(ROOT / "deck.json", create_deck())
        return public_deck()


@router.put("/{code}")
def save_label(code: str, body: Label):
    with LOCK:
        item = next((i for i in deck()["items"] if i["id"] == code), None)
        if not item:
            raise UserError("找不到这个复核任务")
        check(item, body, storage.metadata(item["mid"]))
        current = labels()
        if current.get(code, {}).get("revision", 0) != body.revision:
            raise UserError("标注已变更，请刷新复核页面后重试")
        saved = body.model_dump()
        saved["revision"] += 1
        current[code] = saved
        write_json(ROOT / "labels.json", current)
        return saved


@router.get("/result")
def result():
    return score(deck(), labels())


if __name__ == "__main__":
    storage.initialize()
    data = prepare()
    print(ROOT, len(data["items"]), "items")
    print(result()["cases"])
