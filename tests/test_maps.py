"""Check map selection with small, deterministic visibility meshes."""

import struct
from types import SimpleNamespace as Obj
from zipfile import ZipFile

import numpy as np
import pytest

from aim import config, geometry, ingest, prepare
from aim.kinematics import edge_allowance
from aim.sight import Sight


def wall(x):
    # One triangle in front of the camera covering only the positive-Y half of the view.
    return struct.pack("<4sIII9f3I", b"AWMH", 1, 3, 1, x, 0, -200, x, 0, 200, x, 200, 0, 0, 1, 2)


@pytest.fixture
def maps(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DATA", tmp_path)
    geometry.world.cache_clear()
    assert config.mesh_path("de_mirage").is_relative_to(tmp_path)
    yield tmp_path
    geometry.world.cache_clear()


@pytest.fixture
def header(monkeypatch, tmp_path):
    path = tmp_path / "mirage.dem"
    path.write_bytes(b"PBDEMS2\0" + bytes(1024))
    fields = {"map_name": "maps/de_unknown.vpk", "patch_version": 14200}
    parser = Obj(parse_header=lambda: fields)
    monkeypatch.setattr(ingest, "DemoParser", lambda _: parser)
    monkeypatch.setattr(ingest.storage, "initialize", lambda: None)
    monkeypatch.setattr(ingest.storage, "existing", lambda _: None)
    return fields, path


def test_unknown_map_rejected_before_tick_parsing(header):
    _, path = header
    with pytest.raises(config.UserError):
        config.mesh_path("de_unknown")
    with pytest.raises(config.UserError):
        ingest.ingest(path)


@pytest.mark.parametrize("name", sorted(config.SUPPORTED_MAPS))
def test_header_requires_versioned_mesh_for_14200(name, maps, header, monkeypatch):
    fields, path = header
    fields["map_name"] = f"maps/{name}.vpk"
    config.atomic_write(config.mesh_path("de_mirage"), wall(300))
    if name != "de_mirage":
        config.atomic_write(config.mesh_path("de_mirage", config.ANALYSIS_MESH_VERSION), wall(900))
        # Even when a Mirage mesh exists at both versions it must never be a fallback.
        with pytest.raises(config.UserError, match=name):
            geometry.world(name, config.ANALYSIS_MESH_VERSION)
    with pytest.raises(config.UserError, match=name):
        ingest.ingest(path)

    def reached_events(_):
        raise RuntimeError("events")

    monkeypatch.setattr(ingest, "read_events", reached_events)
    config.atomic_write(config.mesh_path(name, config.ANALYSIS_MESH_VERSION), wall(900))
    with pytest.raises(RuntimeError, match="^events$"):
        ingest.ingest(path)


def test_bad_geometry_is_not_installed(maps):
    archive = maps / "geometry.zip"
    with ZipFile(archive, "w") as z:
        z.writestr("de_mirage.mesh", wall(300))
        z.writestr("de_dust2.mesh", b"corrupt")
    with pytest.raises(config.UserError):
        prepare.extract(archive)
    assert not config.mesh_path("de_dust2").exists()


def test_sight_and_corner_follow_match_map(maps):
    archive = maps / "geometry.zip"
    with ZipFile(archive, "w") as z:
        z.writestr("de_mirage.mesh", wall(300))
        z.writestr("de_dust2.mesh", wall(900))
        z.writestr("de_unknown.mesh", wall(400))
    prepare.extract(archive)
    assert config.mesh_path("de_mirage").read_bytes() == wall(300)
    assert config.mesh_path("de_dust2").read_bytes() == wall(900)
    assert not list(maps.rglob("de_unknown.mesh"))
    actor = Obj(
        pid="a",
        eye=np.zeros((1, 3)),
        angles=np.zeros((1, 2)),
        present=np.array([True]),
        flash=np.zeros(1),
        axes=geometry.basis(np.zeros(1), np.zeros(1)),
        fov=np.array([90.0]),
    )
    actor.forward = actor.axes[0]
    point = np.array([[800.0, 5.0, 0.0]])
    target = Obj(
        pid="b",
        present=actor.present,
        eye=point,
        forward=-actor.forward,
        body=lambda ii: np.repeat(point[ii, None, :], 10, axis=1),
    )
    tape = Obj(n=1, players={}, ticks=np.array([1]), ev={"smokes": []})
    config.atomic_write(config.mesh_path("de_mirage", config.ANALYSIS_MESH_VERSION), wall(900))
    for name, version, visible in [
        ("de_mirage", config.MESH_VERSION, False),
        ("de_dust2", config.MESH_VERSION, True),
        ("de_mirage", config.ANALYSIS_MESH_VERSION, True),
        ("de_mirage", config.MESH_VERSION, False),
    ]:
        tape.meta = {"map": name, "geometry": version}
        sight = Sight(tape, actor, target, True)
        assert bool(sight.visible[0]) == visible
        corner = edge_allowance(actor, target, 0, name, version)
        if visible:
            assert corner is None
        else:
            assert corner["depth"] == pytest.approx(300, abs=0.1)
