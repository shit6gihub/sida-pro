from datetime import date

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from src.core import board_rotation_replay as replay
from src.web.migrations import _m246_board_anomaly, _m253_board_replay_snapshot_name, _m254_session_validation


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(replay, "cn_workbench_clock", lambda: {"latest_completed_date": "2026-11-27"})
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE users (id VARCHAR(36) PRIMARY KEY)"))
        _m246_board_anomaly(conn)
        _m253_board_replay_snapshot_name(conn)
        _m254_session_validation(conn)
    with Session(engine) as session:
        yield session
    engine.dispose()


def insert_sample(db, day: str, code: str, pct: float, *, board_type: str = "industry", archive: bool = False):
    ts = f"{date.fromisoformat(day)} 15:04:00"
    params = {"d": day, "code": code, "name": code + "板块", "pct": pct, "ts": ts, "bt": board_type}
    db.execute(text("""
        INSERT INTO board_research_close (trade_date, board_type, block_code, name, ts, change_pct)
        VALUES (:d, :bt, :code, :name, :ts, :pct)
    """), params)
    if archive:
        db.execute(text("""
            INSERT INTO board_anomaly_snapshots (trade_date, board_type, block_code, name, ts, change_pct)
            VALUES (:d, :bt, :code, :name, :ts, :pct)
        """), params)


def test_close_replay_retains_gaps_coverage_and_exact_archive_provenance(db):
    insert_sample(db, "20261123", "A", -2, archive=True)
    insert_sample(db, "20261123", "B", 3)
    insert_sample(db, "20261125", "A", 4, archive=True)
    insert_sample(db, "20261125", "B", 4)
    insert_sample(db, "20261125", "C", 0)
    insert_sample(db, "20261125", "Concept", 9, board_type="concept")
    insert_sample(db, "20261128", "Ignored", 7)
    data = replay.read_rotation_replay(db, "industry", 5, date(2026, 11, 29), None)
    assert [frame["date"] for frame in data["frames"]] == [f"2026-11-{day}" for day in range(23, 28)]
    assert [frame["coverage"] for frame in data["frames"]] == [2, 0, 3, 0, 0]
    assert data["frames"][1]["boards"] == []
    t0, _, t1 = data["frames"][:3]
    assert (t0["up"], t0["down"], t1["up"], t1["down"]) == (1, 1, 2, 0)
    assert [(row["code"], row["rank"], row["position"]) for row in t1["boards"]] == [
        ("A", 1, 1), ("B", 1, 2), ("C", 3, 3),
    ]
    assert t1["boards"][0]["archive_available"] is True
    assert t1["boards"][1]["archive_available"] is False
    assert t1["boards"][0]["at"] == "2026-11-25T15:04:00+08:00"


def test_a_pinned_board_can_be_outside_all_daily_leaders(db):
    for i in range(12):
        insert_sample(db, "20261127", f"B{i:02d}", 12 - i)
    ordinary = replay.read_rotation_replay(db, "industry", 5, None, None)
    pinned = replay.read_rotation_replay(db, "industry", 5, None, "B11")
    assert len(ordinary["frames"][-1]["boards"]) == 10
    assert pinned["frames"][-1]["coverage"] == 12
    assert pinned["frames"][-1]["boards"][-1]["rank"] == 12
    assert pinned["boards"][-1]["code"] == "B11"
