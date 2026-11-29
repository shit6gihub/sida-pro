"""Read historical terrain from the existing two-minute board sampler."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from src.core.board_anomaly import SCAN_INTERVAL_S, SNAPSHOT_KEEP_DAYS, _as_dt, _f, label_of

_CST = ZoneInfo("Asia/Shanghai")
_SOURCE = "tdx_tq"


def _local_iso(value: Any) -> str:
    parsed = _as_dt(value)
    if parsed is None:
        raise ValueError("Invalid stored board snapshot timestamp")
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=_CST)).isoformat()


def read_replay(
    db: Session, board_type: str, trade_date: date | None, cursor: datetime | None,
    *, inclusive: bool, limit: int,
) -> dict:
    days = db.execute(text(
        "SELECT DISTINCT trade_date FROM board_anomaly_snapshots "
        "WHERE board_type = :bt ORDER BY trade_date DESC LIMIT :days"
    ), {"bt": board_type, "days": SNAPSHOT_KEEP_DAYS}).scalars().all()
    day = trade_date.strftime("%Y%m%d") if trade_date else (days[0] if days else None)
    result: dict[str, Any] = {
        "trade_date": date.fromisoformat(day).isoformat() if day else None,
        "dates": [date.fromisoformat(item).isoformat() for item in days],
        "type": board_type,
        "source": _SOURCE,
        "interval_s": SCAN_INTERVAL_S,
        "retention_days": SNAPSHOT_KEEP_DAYS,
        "next_before": None,
        "layout": [],
        "frames": [],
    }
    if not day or day not in days:
        return result

    condition = ""
    params: dict[str, Any] = {"d": day, "bt": board_type, "lim": limit + 1, "source": _SOURCE}
    if cursor is not None:
        condition = "AND ts <= :cursor" if inclusive else "AND ts < :cursor"
        # 前端把帧时刻经 Date.parse/toISOString 往返，只剩毫秒；库里是微秒。若按毫秒边界
        # 直接比较，用户点的那一帧会被判为"晚于游标"而落到上一帧。采样间隔 120s，
        # 给 inclusive 游标 1s 容差不会跨帧，只是把同一帧的微秒补齐。
        bound = cursor.astimezone(_CST).replace(tzinfo=None)
        params["cursor"] = bound + timedelta(seconds=1) if inclusive else bound
    dates = db.execute(text(f"""
        SELECT DISTINCT ts FROM board_anomaly_snapshots
        WHERE trade_date = :d AND board_type = :bt {condition}
        ORDER BY ts DESC LIMIT :lim
    """), params).scalars().all()
    if not dates:
        return result

    if len(dates) > limit:
        result["next_before"] = _local_iso(dates[limit - 1])
    params.update(first=dates[min(len(dates), limit) - 1], last=dates[0])
    rows = db.execute(text("""
        SELECT s.ts, s.block_code, s.name, s.change_pct, s.amount, s.fund_net,
               e.name AS event_name, e.kind
        FROM board_anomaly_snapshots s
        LEFT JOIN board_anomaly_records e
          ON e.trade_date = s.trade_date AND e.board_type = s.board_type
         AND e.ts = s.ts AND e.block_code = s.block_code AND e.source = :source
        WHERE s.trade_date = :d AND s.board_type = :bt AND s.ts BETWEEN :first AND :last
        ORDER BY s.ts, s.block_code, e.kind
    """), params).mappings()
    frames: dict[str, dict[str, dict]] = {}
    date_label = result["trade_date"]
    for row in rows:
        time = _local_iso(row["ts"])
        code = row["block_code"]
        item = frames.setdefault(time, {}).setdefault(code, {
            "block_code": code, "name": row["name"] or row["event_name"] or code,
            "board_type": board_type, "change_pct": _f(row["change_pct"]),
            "volume": _f(row["amount"]), "fund_net": _f(row["fund_net"]),
            "date": date_label, "has_daily": False, "events": [],
        })
        if row["event_name"] and item["name"] == code:
            item["name"] = row["event_name"]
        if row["kind"]:
            item["events"].append({"kind": row["kind"], "label": label_of(row["kind"])})
    result["frames"] = [{"at": time, "items": list(items.values())} for time, items in frames.items()]

    # A fixed first-sample basis keeps the same geography when the user changes pages.
    layout = db.execute(text("""
        SELECT block_code, name, amount FROM board_anomaly_snapshots
        WHERE trade_date = :d AND board_type = :bt AND ts = (
            SELECT MIN(ts) FROM board_anomaly_snapshots WHERE trade_date = :d AND board_type = :bt
        )
        ORDER BY block_code
    """), params).mappings()
    result["layout"] = [
        {"block_code": row["block_code"], "name": row["name"] or row["block_code"], "board_type": board_type,
         "volume": _f(row["amount"]), "change_pct": None, "fund_net": None, "date": date_label, "has_daily": False}
        for row in layout
    ]
    return result
