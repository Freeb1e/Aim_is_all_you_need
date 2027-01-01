from __future__ import annotations

import os
import time
import uuid
from pathlib import Path

import orjson

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("AIM_DATA_DIR", ROOT / ".aim")).resolve()
DEMO_ROOT = Path(os.environ.get("AIM_DEMO_ROOT", ROOT)).resolve()
DEMO_FOLDERS = ("PRODEMO", "PLAYERDEMO")
SAMPLES = ROOT / "miragedemo"
MESH_VERSION = "2000883"
MESH_PATCH = "14174"
ANALYSIS_MESH_VERSION = "2000950"
# CS2 14200 and the next update share the same six map VPK hashes.
# Awpy's 14200 archive omits Inferno. Use the first complete, identical map set.
ANALYSIS_PATCHES = {"14200", "14201"}
SUPPORTED_MAPS = frozenset(['de_anubis', 'de_cache', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke'])
MESH = DATA / "maps" / MESH_VERSION / "de_mirage.mesh"
SCHEMA = 1
ANALYSIS = 6
MAX_UPLOAD = 2 * 1024**3
SOURCES = ("auto", "hltv", "perfect", "5e", "other")
ASPECTS = ("16:9", "4:3")


class UserError(ValueError):
    """A safe error message to display in the local UI."""


def mesh_path(map_name: str, version: str = MESH_VERSION) -> Path:
    if map_name not in SUPPORTED_MAPS:
        raise UserError(f"尚不支持地图 {map_name or '未知地图'}，当前支持 " + "、".join(sorted(SUPPORTED_MAPS)))
    if version not in (MESH_VERSION, ANALYSIS_MESH_VERSION):
        raise UserError("地图几何版本不可用，请重新导入该场录像")
    return DATA / "maps" / version / (map_name + ".mesh")


def clean_id(mid: str) -> str:
    if not mid or not mid.isascii() or not mid.isalnum() or len(mid) > 40:
        raise UserError("无效的比赛编号")
    return mid


def folder(mid: str) -> Path:
    return DATA / "matches" / clean_id(mid)


def atomic_write(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        temp.write_bytes(data)
        # On Windows a brief read (e.g. the UI polling progress) can hold the
        # destination open without FILE_SHARE_DELETE. Preserve atomicity and
        # only retry that transient class of errors, never truncate in place.
        for delay in (0.005, 0.01, 0.02, 0.04, 0.08, 0.16, 0.32, None):
            try:
                temp.replace(path)
                break
            except PermissionError:
                if delay is None:
                    raise
                time.sleep(delay)
    finally:
        temp.unlink(missing_ok=True)


def write_json(path: Path, obj):
    atomic_write(path, orjson.dumps(obj, option=orjson.OPT_SERIALIZE_NUMPY | orjson.OPT_NON_STR_KEYS))


def read_json(path: Path):
    return orjson.loads(path.read_bytes())


def ensure_data():
    for sub in ("matches", "jobs", "incoming", "maps", "logs"):
        (DATA / sub).mkdir(parents=True, exist_ok=True)
