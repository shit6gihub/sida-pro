"""Dated board research from archived TDX samples and independent daily evidence."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from math import isfinite
from statistics import median
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from src.core.trading_calendar import is_trading_day, next_trading_day, prev_trading_day

CST = ZoneInfo("Asia/Shanghai")
CLOSE_START = time(15)
CLOSE_END = time(15, 5)
HISTORY_DAYS = 180

_CLOSE_INSERT = """
INSERT INTO board_research_close (trade_date, board_type, block_code, name, ts, change_pct)
"""


def record_close_sample(conn: Connection, day: str, at: datetime) -> None:
    """Keep the latest usable sample per board inside the existing post-close sampling window."""
    conn.execute(text(_CLOSE_INSERT + """
        SELECT trade_date, board_type, block_code, name, ts, change_pct
        FROM board_anomaly_snapshots WHERE trade_date = :d AND ts = :at AND change_pct IS NOT NULL
        ON CONFLICT (trade_date, board_type, block_code) DO UPDATE SET
            name = excluded.name, ts = excluded.ts, change_pct = excluded.change_pct
        WHERE excluded.ts > board_research_close.ts
    """), {"d": day, "at": at})


def backfill_close_samples(conn: Connection) -> None:
    conn.execute(text(_CLOSE_INSERT + """
        SELECT trade_date, board_type, block_code, name, ts, change_pct
        FROM (
            SELECT trade_date, board_type, block_code, name, ts, change_pct,
                ROW_NUMBER() OVER (PARTITION BY trade_date, board_type, block_code ORDER BY ts DESC) AS seq
            FROM board_anomaly_snapshots
            WHERE change_pct IS NOT NULL
              AND substr(CAST(ts AS VARCHAR), 12, 8) BETWEEN '15:00:00' AND '15:05:00'
        ) AS samples WHERE seq = 1
        ON CONFLICT (trade_date, board_type, block_code) DO NOTHING
    """))


def as_local(value: datetime | str) -> datetime:
    dt = value if isinstance(value, datetime) else datetime.fromisoformat(value)
    return dt.astimezone(CST) if dt.utcoffset() is not None else dt.replace(tzinfo=CST)


def number(value: Any) -> float | None:
    if value is None:
        return None
    result = float(value)
    return result if isfinite(result) else None


def read_anchor(db: Session, board_type: str, code: str, at: datetime) -> dict | None:
    # 归档深链把帧时刻按毫秒序列化(Date.parse→toISOString), 库里是按微秒存的采样时间;
    # 精确等值会把用户点的那一帧判成"没记录过"。采样间隔 120s, ±1s 窗口不会跨帧,
    # 只用来吸收精度损失(board_replay 的 through 游标用同一套理由)。
    centre = at.replace(tzinfo=None)
    row = db.execute(text("""
        SELECT name, ts, change_pct, amount FROM board_anomaly_snapshots
        WHERE trade_date = :d AND board_type = :bt AND block_code = :code
          AND ts BETWEEN :lo AND :hi
        ORDER BY ts DESC LIMIT 1
    """), {"d": at.strftime("%Y%m%d"), "bt": board_type, "code": code,
           "lo": centre - timedelta(seconds=1), "hi": centre + timedelta(seconds=1)}).mappings().first()
    return {
        "name": row["name"] or code, "snapshot_at": as_local(row["ts"]).isoformat(),
        "snapshot_pct": number(row["change_pct"]), "snapshot_amount": number(row["amount"]),
    } if row else None


def condition_state(pct: float | None, operator: str, target: float) -> str:
    if pct is None:
        return "missing"
    hit = pct >= target if operator == "gte" else pct <= target
    return "met" if hit else "unmet"


def _rotation(db: Session, board_type: str, code: str, day: date) -> dict | None:
    row = db.execute(text("""
        SELECT rank, coverage, change_pct, ts FROM (
            SELECT block_code, change_pct, ts, RANK() OVER (ORDER BY change_pct DESC) AS rank,
                COUNT(*) OVER () AS coverage FROM board_research_close
            WHERE trade_date = :d AND board_type = :bt
        ) AS ranking WHERE block_code = :code
    """), {"d": day.strftime("%Y%m%d"), "bt": board_type, "code": code}).mappings().first()
    return {**row, "ts": as_local(row["ts"]).isoformat()} if row else None


def _theme(db: Session, code: str, day: date) -> dict | None:
    row = db.execute(text("""
        SELECT score, limit_up_cnt FROM theme_mood_daily
        WHERE trade_date = :d AND block_code = :code AND source = 'close' AND settled_at IS NOT NULL
    """), {"d": day.strftime("%Y%m%d"), "code": code}).mappings().first()
    return {"score": number(row["score"]), "limit_up_count": row["limit_up_cnt"]} if row else None


def _lhb(db: Session, symbol: str, anchor: date) -> dict:
    rows = db.execute(text("""
        SELECT DISTINCT d1_pct FROM lhb_institution_daily
        WHERE trade_date = :d AND symbol = :symbol
    """), {"d": anchor.strftime("%Y%m%d"), "symbol": symbol}).scalars()
    values = {pct for row in rows if (pct := number(row)) is not None}
    if not values:
        return {"status": "missing", "return_pct": None}
    if len(values) > 1:
        return {"status": "conflicting", "return_pct": None}
    return {"status": "available", "return_pct": values.pop()}


def read_outcome(db: Session, record: dict, *, now: datetime | None = None) -> dict:
    anchor = date.fromisoformat(record["trade_date"])
    target = next_trading_day(anchor)
    current = as_local(now) if now is not None else datetime.now(CST)
    ready = current.date() > target or (current.date() == target and current.time() >= CLOSE_END)
    code = record["block_code"]
    board_type = record["board_type"]
    outcome = _rotation(db, board_type, code, target) if ready else None
    created = as_local(record["created_at"])
    return {
        "target_date": target.isoformat(),
        "retrospective": (created.date(), created.time()) >= (target, CLOSE_START),
        "status": condition_state(number(outcome["change_pct"]) if outcome else None,
                                  record["operator"], record["threshold"]) if ready else "pending",
        "anchor_rank": _rotation(db, board_type, code, anchor),
        "target_rank": outcome,
        "theme_anchor": _theme(db, code, anchor),
        "theme_target": _theme(db, code, target) if ready else None,
        "lhb": _lhb(db, record["symbol"], anchor) if ready and record["symbol"] else None,
    }


def _sign(value: float) -> int:
    return (value > 0) - (value < 0)


def match_history(db: Session, record: dict) -> dict:
    """Match the direction of three consecutive sessions ending strictly before the observation."""
    anchor = date.fromisoformat(record["trade_date"])
    start = anchor - timedelta(days=HISTORY_DAYS)
    rows = db.execute(text("""
        SELECT trade_date, change_pct FROM board_research_close
        WHERE board_type = :bt AND block_code = :code AND trade_date >= :start AND trade_date < :end
        ORDER BY trade_date
    """), {"bt": record["board_type"], "code": record["block_code"],
           "start": start.strftime("%Y%m%d"), "end": anchor.strftime("%Y%m%d")}).all()
    values = {date.fromisoformat(day): pct for day, raw in rows if (pct := number(raw)) is not None}
    last = prev_trading_day(anchor)
    prev = prev_trading_day(last)
    reference_start = prev_trading_day(prev)
    reference = [values.get(day) for day in [reference_start, prev, last]]
    result: dict[str, Any] = {
        "start_date": start.isoformat(), "end_date": last.isoformat(), "reference": reference,
        "covered_days": len(values), "samples": [], "distribution": None,
    }
    if any(v is None for v in reference):
        return result

    signature = [_sign(v) for v in reference if v is not None]
    samples = []
    for end in values:
        after = next_trading_day(end)
        if after >= reference_start or after not in values or not is_trading_day(end):
            continue
        before = prev_trading_day(end)
        first = prev_trading_day(before)
        if first in values and before in values and [_sign(values[d]) for d in (first, before, end)] == signature:
            samples.append({"match_date": end.isoformat(), "outcome_date": after.isoformat(), "return_pct": values[after]})
    result["samples"] = samples
    if samples:
        returns = [s["return_pct"] for s in samples]
        result["distribution"] = {
            "up": sum(r > 0 for r in returns), "flat": sum(r == 0 for r in returns),
            "down": sum(r < 0 for r in returns), "min": min(returns), "median": median(returns), "max": max(returns),
        }
    return result
