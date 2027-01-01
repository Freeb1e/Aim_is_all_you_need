"""Identify tournaments from the demo directory layout or a local catalog."""

import csv
import os
import re
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from . import config
from .demo_folder import linked


def from_directory(path: Path):
    event = re.fullmatch(r"\d{4}-\d\d_(.+)_(\d+)", path.parent.parent.name)
    series = re.fullmatch(r"(\d{4}-\d\d-\d\d)_vs_.+_(\d+)", path.parent.name)
    if not event or not series:
        return None
    try:
        day = date.fromisoformat(series[1])
    except ValueError:
        return None
    order = re.search(r"-m(\d+)-", path.stem)
    part = re.search(r"-p(\d+)$", path.stem)
    return dict(
        eventId=event[2],
        event=event[1].replace("-", " "),
        series=series[2],
        played=day.isoformat(),
        mapId=f"{series[2]}-{order[1]}" if order else None,
        order=int(order[1]) if order else 0,
        part=int(part[1]) if part else 1,
    )


@lru_cache(maxsize=64)
def _catalog(path, stamp, size):
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            try:
                digest = row["SHA-256"].strip().lower()
                if not re.fullmatch("[a-f0-9]{64}", digest):
                    continue
                when = datetime.fromisoformat(row["北京时间"])
                if when.tzinfo:
                    when = when.astimezone(timezone(timedelta(hours=8)))
                if not all(row[k] for k in ("赛事 ID", "赛事", "比赛 ID", "地图统计 ID")):
                    continue
                players = {
                    p.strip().casefold()
                    for k, v in row.items()
                    if k and k.endswith("选手") and v
                    for p in v.split(",")
                }
                rows[digest] = (
                    dict(
                        eventId=row["赛事 ID"],
                        event=row["赛事"],
                        series=row["比赛 ID"],
                        played=when.replace(tzinfo=None).isoformat(),
                        mapId=row["地图统计 ID"],
                        order=int(row["图序"]),
                        part=int(row["分段"]),
                        parts=int(row["本图总段数"]),
                    ),
                    players,
                )
            except (KeyError, TypeError, ValueError, AttributeError):
                continue
    return rows


def catalogs():
    for directory in config.DEMO_FOLDERS:
        root = config.DEMO_ROOT / directory
        if linked(root) or not root.is_dir():
            continue
        for base, dirs, names in os.walk(root):
            dirs[:] = [d for d in dirs if not linked(Path(base) / d)]
            path = Path(base) / "demos.csv"
            if "demos.csv" not in names or linked(path):
                continue
            try:
                stat = path.stat()
                yield _catalog(path, stat.st_mtime_ns, stat.st_size)
            except (OSError, UnicodeError, csv.Error):
                continue
