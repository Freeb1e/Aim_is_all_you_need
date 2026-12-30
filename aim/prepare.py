"""Install the versioned static visibility geometry once, outside Git."""

from __future__ import annotations

import argparse
import shutil
import struct
import tempfile
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

from .config import (
    ANALYSIS_MESH_VERSION,
    MESH,
    MESH_VERSION,
    SUPPORTED_MAPS,
    UserError,
    atomic_write,
    mesh_path,
)

URL = "https://github.com/pnxenopoulos/awpy-data/releases/download/{version}/geometry.zip"


def mesh_bytes(data: bytes):
    if len(data) < 16:
        raise UserError("地图文件不完整")
    magic, version, nv, nt = struct.unpack_from("<4sIII", data)
    if magic != b"AWMH" or version != 1 or not nv or not nt or len(data) != 16 + 12 * (nv + nt):
        raise UserError("地图几何格式不匹配，需要 AWMH v1")
    return nv, nt


def extract(archive, version=MESH_VERSION):
    maps = {}
    with ZipFile(archive) as z:
        for name in sorted(SUPPORTED_MAPS):
            if name + ".mesh" not in z.namelist():
                continue
            entry = z.getinfo(name + ".mesh")
            if entry.file_size > 32 * 1024 * 1024:
                raise UserError("地图数据大小异常")
            data = z.read(entry)
            mesh_bytes(data)
            maps[mesh_path(name, version)] = data
    if not maps:
        raise UserError("压缩包中没有支持的地图几何")
    for dest, data in maps.items():
        atomic_write(dest, data)


def install(archive: Path | None = None, analysis_archive: Path | None = None):
    for version, names, path in [
        (MESH_VERSION, ("de_mirage",), archive),
        (ANALYSIS_MESH_VERSION, SUPPORTED_MAPS, analysis_archive),
    ]:
        if path is not None:
            extract(path, version)
        missing = [name for name in names if not mesh_path(name, version).is_file()]
        if not missing:
            continue
        if path is not None:
            raise UserError("离线地图包缺少 " + "、".join(sorted(missing)))
        print(f"准备静态遮挡数据 · Awpy {version}", flush=True)
        with tempfile.TemporaryFile() as stream:
            with urlopen(URL.format(version=version), timeout=90) as response:
                shutil.copyfileobj(response, stream, 1024 * 1024)
            stream.seek(0)
            extract(stream, version)
        for name in missing:
            if not mesh_path(name, version).is_file():
                raise UserError(f"地图包缺少 {name} 的静态遮挡数据")
    return MESH


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--analysis-archive", type=Path)
    args = parser.parse_args()
    print(install(args.archive, args.analysis_archive))
