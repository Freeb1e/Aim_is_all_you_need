"""Analytical player-height projection of the mesh, used for orientation only."""

from __future__ import annotations

import struct
from functools import lru_cache
from threading import Lock

import numpy as np

from .config import MESH, atomic_write
from .geometry import F32, direction, world

# The plan includes the playable extent with a 100+ unit border.
LEFT, TOP, WIDTH, HEIGHT, PITCH = -2784, 1088, 544, 484, 8
HEADER = struct.pack("<5i", LEFT, TOP, WIDTH, HEIGHT, PITCH)
CACHE = MESH.with_name("plan-3.bin")
_lock = Lock()


def project():
    scene = world()
    row, col = np.indices((HEIGHT, WIDTH), dtype=F32)
    p = np.stack([LEFT + PITCH * (col + 0.5), TOP - PITCH * (row + 0.5), np.zeros_like(row)], axis=-1)
    layers = []
    vertical = np.zeros_like(p)
    vertical[:, :, 2] = -1
    # Take the highest locally accessible surface below roofs. Unlike a
    # collision ray this is just a schematic, with some stacked floors merged.
    for z in range(48, -400, -56):
        p[:, :, 2] = z
        dz = scene.distance(p, vertical)
        candidate = (dz < 56.01) & (z - dz > -409) & (z - dz < 34)
        pos = p[candidate]
        pos[:, 2] -= dz[candidate] - 1
        up = np.zeros_like(pos)
        up[:, 2] = 1
        ok = scene.distance(pos, up) > 62
        pos[:, 2] += 34
        for ray in ((1, 0, 0), (-1, 0, 0), (0, -1, 0), (0, 1, 0)):
            ok &= scene.distance(pos, np.broadcast_to(ray, pos.shape)) > 10
        pos[:, 2] -= 34
        ground = np.zeros(row.shape, dtype=np.uint8)
        ground[candidate] = np.where(ok, (pos[:, 2] + 410) * 0.50, 0).astype("u1")
        layers.append(ground)
    ground = accessible(np.stack(layers))
    # The physics mesh includes broad exterior ledges beyond the CT ramp and
    # behind apartments. Only mask them in the schematic; never trim the scene.
    x, y = p[:, :, 0], p[:, :, 1]
    exterior = ((x < -2040) & (y < -948)) | ((x < -1810) & (y < -940) & (y > -1710))
    exterior |= ((x < -1900) & (y < -2080)) | (y > 952) | ((x < -2410) & (y > 610))
    ground[exterior] = 0
    adjacent = sum(
        np.roll(ground > 0, (x, y), axis=(1, 0)).astype("u1")
        for x in (-1, 0, 1)
        for y in (-1, 0, 1)
        if x or y
    )
    ground[adjacent < 4] = 0
    return HEADER + ground.tobytes()


def accessible(layers):
    # At most one floor per 56 HU band. Flood nearby cells of similar height
    # from inside the major lanes so rooftops and the space outside the map
    # are not confused with playable lanes. Project down only after the flood.
    block = WIDTH * HEIGHT
    values = layers.ravel().tolist()
    seen = bytearray(len(values))
    stack = []
    anchors = [
        (-700, -538, -265),
        (-490, -1970, -168),
        (-1940, 240, -168),
        (1230, -160, -168),
        (-1650, -1600, -262),
        (-1140, -720, -167),
        (345, -2090, -40),
        (-1280, 736, -47),
        (-1920, -540, -168),
        (-1020, 120, -367),
        (-1136, -216, -57),
        (355, 796, -147),
    ]
    for x, y, z in anchors:
        ix = (x - LEFT) // PITCH
        iy = (TOP - y) // PITCH
        for offset in range(0, len(values), block):
            for j in range(-5, 6):
                for k in range(-5, 6):
                    a = offset + (iy + j) * WIDTH + ix + k
                    if values[a] and abs(values[a] * 2 - 411 - z) < 29:
                        stack.append(a)
                        seen[a] = 1
    while stack:
        i = stack.pop()
        z = values[i]
        col = i % WIDTH
        row = (i % block) // WIDTH
        if col == 0 or col == WIDTH - 1 or row == 0 or row == HEIGHT - 1:
            continue
        for n in (i - WIDTH, i - 1, i + 1, i + WIDTH):
            for j in (n, n - block, n + block):
                if 0 <= j < len(values) and not seen[j] and values[j] and abs(z - values[j]) <= 11:
                    seen[j] = 1
                    stack.append(j)
    return (layers * np.frombuffer(seen, "u1").reshape(layers.shape)).max(axis=0)


@lru_cache(maxsize=1)
def floor_plan():
    with _lock:
        if CACHE.is_file() and CACHE.stat().st_mtime_ns >= MESH.stat().st_mtime_ns:
            data = CACHE.read_bytes()
            if data.startswith(HEADER) and len(data) == len(HEADER) + WIDTH * HEIGHT:
                return data
        data = project()
        atomic_write(CACHE, data)
        return data


def sight_fan(eyes, yaw, scene):
    """61 horizontal rays in two-degree increments, from yaw-60 to yaw+60."""
    degrees = yaw[:, None] + np.arange(-60, 61, 2, dtype=F32)
    rays = direction(degrees, np.zeros_like(degrees))
    distances = scene.distance(eyes[:, None], rays)
    return np.rint(np.clip(distances, 0, 4000)).astype("uint16")
