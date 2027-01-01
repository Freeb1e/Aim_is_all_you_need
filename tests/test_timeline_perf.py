"""Synthetic Parquet tracks exercise both aligned and sparse recordings."""

import numpy as np
import pandas as pd
import pytest

from aim import timeline
from aim.config import write_json


@pytest.mark.parametrize("missing", ["none", "tick", "coordinate", "weapon"])
def test_round_tracks(tmp_path, monkeypatch, missing):
    monkeypatch.setattr(timeline, "folder", lambda mid: tmp_path)
    a, b = 76561198000000003, 76561198000000002
    meta = dict(id="demo", rounds=[{}], interval=1 / 64, step=1)
    write_json(
        tmp_path / "1.json",
        dict(
            sides={str(a): 2, str(b): 3},
            shots=[dict(pid=str(a), tick=2, weapon="AWP")],
            deaths=[dict(pid=str(b), target=str(a), tick=3)],
            hits=[],
        ),
    )
    df = pd.DataFrame(
        dict(
            steamid=np.array([a, b, 123] * 4, dtype=np.uint64),
            tick=np.arange(1, 5).repeat(3),
            X=np.arange(12, dtype=np.float32),
            Y=0,
            Z=10,
            yaw=30,
            pitch=-15,
            alive=True,
            health=100,
            place="Site",
            weapon="AK-47",
            duck=0,
            scoped=False,
            air=False,
            fov=90,
            flash=0,
        )
    )
    df["time"] = df.tick / 64
    df.loc[0, ["weapon", "scoped", "fov"]] = ["AWP", True, 40]
    df.loc[6:, "weapon"] = "Knife"
    df.loc[6, ["alive", "health", "place"]] = [False, 0, "Camera"]
    if missing == "tick":
        df = df.drop(index=4)
    elif missing == "coordinate":
        df.loc[4, "X"] = np.nan
    elif missing == "weapon":
        df.loc[4, "weapon"] = None
    df.to_parquet(tmp_path / "1.parquet", index=False)
    tape = timeline.Tape(meta, 1)
    assert list(tape.players) == [str(a), str(b)]
    first, second = tape.players.values()
    assert first.feet.dtype == first.angles.dtype == np.float32
    assert first.health.dtype == np.int16
    assert first.gun.tolist() == ["AWP", "AK-47", "AK-47", "Knife"]
    assert first.gun_active.tolist() == [True, True, True, False]
    assert first.place[2] == "Site"
    assert first.present[2] and not first.alive[2]
    assert first.fov[1] == 40 and first.raw_fov[1] == 90 and first.scope_shot[1]
    complete = missing not in {"tick", "coordinate"}
    assert second.valid.tolist() == [True, complete, True, True]
    assert second.alive.tolist() == second.valid.tolist()
    assert second.feet[:, 0].tolist() == [1, 4 if complete else 1, 7, 10]
    assert second.gun_active.tolist() == [True, missing != "weapon", False, False]
