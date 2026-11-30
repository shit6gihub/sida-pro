"""Daily board rotation replay from the retained TDX close-window samples."""
from __future__ import annotations

from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from src.core.session_validation import as_local, number
from src.core.trading_calendar import cn_workbench_clock, prev_trading_day, trading_day_anchor

TOP_BOARDS = 10


def read_rotation_replay(
    db: Session, board_type: str, days: int, end: date | None, board: str | None,
) -> dict[str, Any]:
    latest = date.fromisoformat(cn_workbench_clock()["latest_completed_date"])
    last = trading_day_anchor(min(end, latest)) if end else latest
    calendar = [last]
    for _ in range(days - 1):
        calendar.append(prev_trading_day(calendar[-1]))
    calendar.reverse()
    frames: dict[str, dict] = {
        day.strftime("%Y%m%d"): {"date": day.isoformat(), "coverage": 0, "up": 0, "down": 0, "boards": []}
        for day in calendar
    }

    rows = db.execute(text("""
        WITH ranked AS (
            SELECT trade_date, block_code, name, ts, change_pct,
                RANK() OVER (PARTITION BY trade_date ORDER BY change_pct DESC) AS rank,
                ROW_NUMBER() OVER (PARTITION BY trade_date ORDER BY change_pct DESC, block_code) AS position,
                COUNT(*) OVER (PARTITION BY trade_date) AS coverage,
                SUM(CASE WHEN change_pct > 0 THEN 1 ELSE 0 END) OVER (PARTITION BY trade_date) AS rising,
                SUM(CASE WHEN change_pct < 0 THEN 1 ELSE 0 END) OVER (PARTITION BY trade_date) AS falling
            FROM board_research_close
            WHERE board_type = :board_type AND trade_date >= :start AND trade_date <= :end
        ), featured AS (
            SELECT DISTINCT block_code FROM ranked WHERE position <= :top
        )
        SELECT r.*, EXISTS (
            SELECT 1 FROM board_anomaly_snapshots s
            WHERE s.trade_date = r.trade_date AND s.board_type = :board_type
              AND s.block_code = r.block_code AND s.ts = r.ts
        ) AS archive_available
        FROM ranked r
        WHERE r.block_code IN (SELECT block_code FROM featured) OR r.block_code = :board
        ORDER BY r.trade_date, r.position
    """), {
        "board_type": board_type, "start": calendar[0].strftime("%Y%m%d"), "end": last.strftime("%Y%m%d"),
        "top": TOP_BOARDS, "board": board,
    }).mappings()

    boards = {}
    for row in rows:
        frame = frames.get(row["trade_date"])
        if frame is None:
            continue
        code = row["block_code"]
        value = number(row["change_pct"])
        if value is None:
            continue
        if row["name"] or code not in boards:
            boards[code] = {"code": code, "name": row["name"] or code}
        frame.update(coverage=row["coverage"], up=row["rising"], down=row["falling"])
        frame["boards"].append({
            "code": code, "rank": row["rank"], "position": row["position"],
            "change_pct": value, "at": as_local(row["ts"]).isoformat(),
            "archive_available": bool(row["archive_available"]),
        })

    return {
        "board_type": board_type, "source": "tdx_tq", "top": TOP_BOARDS,
        "latest_completed_date": latest.isoformat(), "frames": list(frames.values()), "boards": list(boards.values()),
    }
