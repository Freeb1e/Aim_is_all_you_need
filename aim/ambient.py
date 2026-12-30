"""Optional, offline light bake for the viewer. It never feeds the analysis."""

from __future__ import annotations

import struct
import time

import numpy as np

from .config import MESH, atomic_write
from .geometry import F32, world

VOLUME = MESH.with_name("ambient-v1.bin")
# world-space lower boundary, spacing and dimensions (x fastest)
BASE = (-2976, -3040, -384)
PITCH = 16
SIZE = (288, 272, 60)


def bake():
    if VOLUME.is_file():
        return VOLUME
    mesh = world()
    x, y, z = SIZE
    # Rotate successive directions by the golden angle for uniform sky coverage.
    indices = np.arange(22)
    h = (indices + 0.5) / len(indices) * 2 - 1
    radius = np.sqrt(1 - h * h)
    turn = indices * (np.pi * (3 - np.sqrt(5)))
    directions = np.column_stack((radius * np.sin(turn), radius * np.cos(turn), h)).astype(F32)
    weights = 1 + 0.45 * h
    weights /= weights.sum()
    output = np.empty((z, y, x), np.uint8)
    points = np.empty((x * y, 3), F32)
    points[:, 0] = BASE[0] + (np.tile(np.arange(x), y) + 0.5) * PITCH
    points[:, 1] = BASE[1] + (np.repeat(np.arange(y), x) + 0.5) * PITCH
    for i in range(z):
        points[:, 2] = BASE[2] + (i + 0.5) * PITCH
        value = np.zeros(x * y, F32)
        for d, weight in zip(directions, weights, strict=True):
            hit = mesh.distance(points, np.broadcast_to(d, points.shape))
            # Near corners and larger covered spaces have different falloffs.
            value += weight * (0.62 * np.minimum(hit / 85, 1) + 0.38 * np.minimum(hit / 395, 1))
        output[i] = np.rint(255 * np.clip(value, 0, 1)).astype(np.uint8).reshape(y, x)
    header = struct.pack("<4sIII4f", b"AIAO", *SIZE, *BASE, PITCH)
    atomic_write(VOLUME, header + output.tobytes())
    return VOLUME


if __name__ == "__main__":
    t0 = time.perf_counter()
    print("Preparing ambient occlusion for the viewer...", flush=True)
    print(bake(), f"{time.perf_counter() - t0:.1f}s")
