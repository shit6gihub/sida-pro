"""Contract tests for the historical board replay window (m253)."""

from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from src.core.board_replay import read_replay

CST = ZoneInfo("Asia/Shanghai")


def _session():
    engine = create_engine("sqlite://", future=True)
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE board_anomaly_snapshots ("
            "trade_date VARCHAR(8), ts DATETIME, block_code VARCHAR(16), board_type VARCHAR(16), "
            "price REAL, change_pct REAL, amount REAL, fund_net REAL, name VARCHAR(64), "
            "PRIMARY KEY (ts, block_code))"
        ))
        conn.execute(text(
            "CREATE TABLE board_anomaly_records ("
            "trade_date VARCHAR(8), board_type VARCHAR(16), ts DATETIME, block_code VARCHAR(16), "
            "source VARCHAR(16), name VARCHAR(64), kind VARCHAR(32))"
        ))
        for ts, chg in (
            (datetime(2026, 11, 27, 10, 0, 0, 123456), 1.2),
            (datetime(2026, 11, 27, 10, 2, 0, 500000), 1.5),
        ):
            conn.execute(text(
                "INSERT INTO board_anomaly_snapshots "
                "(trade_date, ts, block_code, board_type, price, change_pct, amount, fund_net, name) "
                "VALUES ('20261127', :ts, 'BK1', 'industry', 10.0, :chg, 1000.0, 5.0, '半导体')"
            ), {"ts": ts, "chg": chg})
    return Session(engine)


def test_inclusive_cursor_tolerates_millisecond_round_trip():
    """前端 Date.parse→toISOString 只保留毫秒，不能因此把用户点的那一帧排除掉。"""
    db = _session()
    cursor = datetime(2026, 11, 27, 10, 0, 0, 123000, tzinfo=CST)
    data = read_replay(db, "industry", datetime(2026, 11, 27).date(), cursor, inclusive=True, limit=10)
    # 只有 10:00 那一帧在游标之前；没有 1s 容差时它会因 123456µs > 123000µs 被排除。
    assert [frame["at"] for frame in data["frames"]] == ["2026-11-27T10:00:00.123456+08:00"]


def test_exclusive_cursor_still_excludes_the_same_instant():
    db = _session()
    cursor = datetime(2026, 11, 27, 10, 2, 0, 500000, tzinfo=CST)
    data = read_replay(db, "industry", datetime(2026, 11, 27).date(), cursor, inclusive=False, limit=10)
    assert [frame["at"] for frame in data["frames"]] == ["2026-11-27T10:00:00.123456+08:00"]
    assert data["next_before"] is None
