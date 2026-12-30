"""Enumerate local recordings without uploading, copying, or changing the source directory."""

from __future__ import annotations

import os
from pathlib import Path

from .config import MAX_UPLOAD, ROOT, UserError


def directory_path(directory: str) -> Path:
    value = directory.strip().strip('"')
    if not value or "\x00" in value or value.startswith(("//", "\\\\")):
        raise UserError("请输入本机目录，如 PRODEMO 或 D:\\Demos")
    path = Path(value)
    if not path.is_absolute():
        if path.drive or path.root or ".." in path.parts:
            raise UserError("请使用本机绝对路径或项目内相对路径")
        path = ROOT / path
    try:
        root = path.resolve(strict=True)
        if not root.is_dir() or root.drive.startswith("\\\\"):
            raise UserError("请选择本机目录")
        return root
    except (OSError, RuntimeError) as exc:
        raise UserError("目录不存在或无法读取，请检查目录路径和权限") from exc


def linked(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


def scan(directory: str, recursive: bool):
    root = directory_path(directory)
    files = []
    skipped = 0

    def inaccessible(exc):
        nonlocal skipped
        if exc.filename == str(root):
            raise UserError("无法读取该目录，请检查权限") from exc
        skipped += 1

    for base, dirs, names in os.walk(root, onerror=inaccessible):
        current = Path(base)
        dirs[:] = sorted(d for d in dirs if recursive and not linked(current / d))
        for name in sorted(names):
            path = current / name
            if path.suffix.lower() != ".dem" or linked(path):
                skipped += 1
                continue
            try:
                info = path.stat()
                if not path.is_file():
                    skipped += 1
                    continue
            except OSError:
                skipped += 1
                continue
            files.append(
                dict(
                    relative=path.relative_to(root).as_posix(),
                    size=info.st_size,
                    modified=info.st_mtime_ns // 1_000_000,
                )
            )
    return dict(files=files, skipped=skipped)


def recording(directory: str, relative: str, size: int, modified: int) -> Path:
    root = directory_path(directory)
    item = Path(relative)
    if (
        item.anchor
        or ".." in item.parts
        or ":" in relative
        or "\x00" in relative
        or item.suffix.lower() != ".dem"
    ):
        raise UserError("请选择目录中已解压的 .dem 文件")
    path = root
    try:
        for part in item.parts:
            path = path / part
            if linked(path):
                raise UserError("请直接选择原始录像，不能通过目录链接导入")
        if not path.is_file() or not path.resolve(strict=True).is_relative_to(root):
            raise UserError("录像已移走，请重新扫描目录")
        info = path.stat()
    except OSError as exc:
        raise UserError("无法读取该录像，请重新扫描目录") from exc
    if info.st_size != size or info.st_mtime_ns // 1_000_000 != modified:
        raise UserError("扫描后文件已变化，请等待下载完成并重新扫描")
    if size < 1024 or size > MAX_UPLOAD:
        raise UserError("录像文件过小或超过 2 GiB 上限")
    return path
