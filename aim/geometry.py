"""Z-up Source coordinates throughout, pitch positive down, yaw positive left."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

from .config import MESH_VERSION, UserError, mesh_path
from .prepare import mesh_bytes

F32 = np.float32


class Geometry:
    def __init__(self, data: bytes):
        nv, nt = mesh_bytes(data)
        vertices = np.frombuffer(data, "<f4", nv * 3, 16).reshape(-1, 3)
        indices = np.frombuffer(data, "<u4", nt * 3, 16 + nv * 12).reshape(-1, 3)
        self.triangles = np.ascontiguousarray(vertices[indices], dtype=F32)
        self.scene = EmbreeScene()
        self.model = TriangleMesh(self.scene, self.triangles)
        self.distance([[0, 0, 1000]], [[0, 0, -1]])  # commit before sharing

    def distance(self, origins, unit):
        """First wall distance. Input directions are unit-length, output HU."""
        directions = np.asarray(unit, dtype=F32)
        origins = np.broadcast_to(origins, directions.shape)
        shape = directions.shape[:-1]
        if not directions.size:
            return np.empty(shape, F32)
        dist = self.scene.run(
            np.require(origins.reshape(-1, 3), dtype=F32, requirements=["C", "W"]),
            np.require(directions.reshape(-1, 3), dtype=F32, requirements=["C", "W"]),
            query="DISTANCE",
        )
        return np.asarray(dist).reshape(shape)

    def clear(self, origins, ends):
        delta = ends - origins
        length = norm(delta)
        return self.distance(origins, delta / np.maximum(length[..., None], 0.01)) >= length - 0.15


@lru_cache(maxsize=7)
def world(map_name="de_mirage", version=MESH_VERSION):
    mesh = mesh_path(map_name, version)
    if not mesh.is_file():
        raise UserError(f"缺少 {map_name} 的遮挡数据，请运行 setup.cmd 准备地图")
    return Geometry(mesh.read_bytes())


def norm(v):
    return np.sqrt(np.einsum("...i,...i->...", v, v))


def dot(a, b):
    return np.einsum("...i,...i->...", a, b)


def normalize(v):
    return v / np.maximum(norm(v)[..., None], 1e-6)


def direction(yaw, pitch):
    y, p = np.radians(yaw), np.radians(pitch)
    return np.stack((np.cos(y) * np.cos(p), np.sin(y) * np.cos(p), -np.sin(p)), axis=-1)


def basis(yaw, pitch):
    f = direction(yaw, pitch)
    y = np.radians(yaw)
    r = np.stack((np.sin(y), -np.cos(y), np.zeros_like(y)), axis=-1)
    return f, r, np.cross(r, f)


def angle(a, b):
    """Robust both at tiny errors and at the yaw seam."""
    return np.degrees(np.arctan2(norm(np.cross(a, b)), dot(a, b)))


def offsets(delta, axes):
    """Position of a direction relative to the camera, positive right and up."""
    f, r, u = axes
    depth = dot(delta, f)
    return np.degrees(
        np.stack(
            (
                np.arctan2(dot(delta, r), depth),
                np.arctan2(dot(delta, u), depth),
            ),
            axis=-1,
        )
    )


def frustum_tangent(fov43, wide: bool):
    v = np.tan(np.radians(fov43) * 0.5) * 0.75
    return v * (16 / 9 if wide else 4 / 3), v


def in_view(delta, axes, fov43, wide: bool, pad=0.0):
    f, r, u = axes
    depth = dot(delta, f)
    h, v = frustum_tangent(fov43, wide)
    return (
        (depth > 0) & (np.abs(dot(delta, r)) <= depth * h + pad) & (np.abs(dot(delta, u)) <= depth * v + pad)
    )


def eye_position(feet, duck):
    eye = feet.copy()
    eye[..., 2] += 64.0 - 18.0 * duck
    return eye


# Local rightward offset, standing height, crouching height drop (HU).
# Shared with the browser's debug overlay to keep ray probes and labels aligned.
PROBES = np.array(
    [
        [0, 64, 18],
        [0, 48, 14],
        [9, 51, 15],
        [-9, 51, 15],
        [0, 34, 14],
        [5, 15, 5],
        [-5, 15, 5],
        [0, 68, 18],
        [3.2, 64, 18],
        [-3.2, 64, 18],
    ],
    F32,
)


def body_points(feet, duck, yaw):
    """Head centre, chest, shoulders, pelvis, shins, upper head and sides."""
    y = np.radians(yaw)
    lateral = np.stack((np.sin(y), -np.cos(y), np.zeros_like(y)), axis=-1)
    widths, heights, drops = PROBES.T
    q = feet[..., None, :] + lateral[..., None, :] * widths[:, None]
    q[..., 2] += heights - duck[..., None] * drops
    return q


def smoke_intersects(origins, ends, start_ticks, smokes):
    """Conservative smoke risk, never treated as proof that sight is impossible."""
    out = np.zeros(len(origins), dtype=bool)
    for s in smokes:
        mask = (start_ticks >= s["start"]) & (start_ticks <= s["end"])
        if not mask.any():
            continue
        center = np.asarray(s["pos"], F32) + [0, 0, 58]
        d = ends[mask] - origins[mask]
        rel = center - origins[mask]
        k = np.clip(dot(rel, d) / np.maximum(dot(d, d), 1e-5), 0, 1)
        out[mask] |= norm(rel - d * k[:, None]) < 144
    return out
