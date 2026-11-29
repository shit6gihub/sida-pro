from datetime import date, datetime, timezone

import pytest

from src.core import trading_calendar as cal


@pytest.mark.parametrize(
    ("clock", "phase", "label"),
    [
        ("09:14:59", "premarket", "盘前准备"),
        ("09:15:00", "auction", "集合竞价 · 可撤单"),
        ("09:20:00", "auction", "集合竞价 · 不可撤单"),
        ("09:25:00", "auction", "竞价结果 · 等待开盘"),
        ("09:30:00", "intraday", "连续交易"),
        ("11:30:00", "intraday", "午间休市"),
        ("13:00:00", "intraday", "连续交易"),
        ("14:59:59", "intraday", "连续交易"),
        ("15:00:00", "after_hours", "已收盘"),
    ],
)
def test_workbench_stage_and_completed_session_at_boundaries(clock, phase, label):
    now = datetime.fromisoformat(f"2026-11-27T{clock}+08:00")
    result = cal.cn_workbench_clock(now.astimezone(timezone.utc))
    assert result == {
        "phase": phase,
        "phase_text": label,
        "trade_date": "2026-11-27",
        "latest_completed_date": "2026-11-27" if phase == "after_hours" else "2026-11-26",
        "observed_at": now.isoformat(),
    }


@pytest.mark.parametrize("day", ["2026-11-29", "2026-11-30"])
def test_workbench_on_weekend_or_exchange_holiday(monkeypatch, day):
    holiday = date(2026, 11, 30)
    monkeypatch.setattr(cal, "is_trading_day", lambda day: day.weekday() < 5 and day != holiday)
    result = cal.cn_workbench_clock(datetime.fromisoformat(f"{day}T09:20:00+08:00"))
    assert result["phase"] == "after_hours"
    assert result["phase_text"] == "休市 · 回看最近交易日"
    assert result["trade_date"] == result["latest_completed_date"] == "2026-11-27"
