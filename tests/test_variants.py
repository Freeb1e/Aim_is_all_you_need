"""Constructed parser variants, never presented as real provider fixtures."""

from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from aim import ingest
from aim.global_metrics import sprays


def test_optional_fields_missing_and_live_periods():
    class Compact:
        def parse_ticks(self, columns):
            if set(columns) - set(ingest.CORE):
                raise ValueError("optional property not supported by this parser build")
            ticks = np.arange(0, 600)
            return pd.DataFrame(
                dict(
                    tick=ticks,
                    steamid=12,
                    name="Player",
                    game_time=ticks / 64,
                    X=0,
                    Y=0,
                    Z=1,
                    yaw=0,
                    pitch=0,
                    is_alive=True,
                    team_num=3,
                    health=100,
                )
            )

    missing = []
    df = ingest.collect_ticks(Compact(), missing)
    assert len(missing) == len(ingest.OPTIONAL)
    assert ingest.sample_interval(df) == (1 / 64, 1)
    assert df.weapon.iloc[32] == ""
    df["is_freeze_period"] = (df.tick < 42) | df.tick.between(251, 300)
    events = {"round_end": [dict(tick=250, winner=3), dict(tick=599, winner="TERRORIST")]}
    rounds = ingest.find_rounds(events, df)
    assert [(r["start"], r["end"], r["winner"]) for r in rounds] == [(42, 250, "CT"), (301, 599, "T")]
    df["is_freeze_period"] = False
    assert [r["start"] for r in ingest.find_rounds(events, df)] == [0, 251]


def test_restart_prefix_is_not_scored():
    df = pd.DataFrame(dict(tick=np.arange(2000), is_freeze_period=False, is_warmup_period=False))
    raw = {
        "round_freeze_end": [dict(tick=20), dict(tick=650), dict(tick=1200)],
        "round_end": [
            dict(tick=499, winner="CT"),
            dict(tick=1150, winner=2),
            dict(tick=1910, winner="Counter-Terrorists"),
        ],
        "round_announce_match_start": [dict(tick=640)],
    }
    result = ingest.find_rounds(raw, df)
    assert [(r["number"], r["winner"]) for r in result] == [(1, "T"), (2, "CT")]


def bullet_events(n=11):
    raw = {"bullet_impact": [], "fire_bullets": []}
    for i in range(n):
        common = dict(tick=i * 6, index=i, user_steamid="1")
        raw["fire_bullets"].append(
            dict(**common, item_def_index=7, origin_x=0, origin_y=0, origin_z=64, angles_x=0, angles_y=0)
        )
        raw["bullet_impact"].append(dict(**common, x=500, y=i - 5, z=64))
    return raw


def series(raw):
    events = ingest.event_stream(raw, dict(number=1, start=0, end=100), 1 / 64, {"1": 2})
    tape = SimpleNamespace(index=lambda t: t, interval=1 / 64, number=1)
    actor = SimpleNamespace(
        shots=events["shots"],
        angles=np.zeros((101, 2)),
        side=2,
        deaths=[],
        place=[""] * 101,
        duck=np.zeros(101),
        speed=np.zeros(101),
    )
    return sprays(tape, actor, {}, {}, set())[0]


def test_actual_impacts_are_independent_of_event_angles():
    raw = bullet_events()
    group = series(raw)
    assert group["impactCircle"]["r90"] > 0
    assert group["fireCircle"]["r90"] == pytest.approx(0)
    assert group["impactCircle"]["count"] == 11
    raw["bullet_impact"].append(raw["bullet_impact"][0].copy())
    one = series(raw)
    assert one["impactCircle"]["count"] == 10
    assert one["points"][0]["impact"] is None
    assert one["points"][0]["rawImpactCount"] == 2
    raw["bullet_impact"] = []
    no_data = series(raw)
    assert no_data["impactCircle"]["count"] == 0
    assert no_data["impactCircle"]["r50"] is None
    assert no_data["fireCircle"]["count"] == 11


def test_unresolved_same_tick_shot_impact_is_not_guessed():
    raw = bullet_events(1)
    raw["fire_bullets"].append({**raw["fire_bullets"][0], "index": 1})
    events = ingest.event_stream(raw, dict(number=1, start=0, end=60), 1 / 64, {"1": 2})
    assert len(events["shots"]) == 2
    assert all(not s["impacts"] for s in events["shots"])
