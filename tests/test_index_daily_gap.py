"""指数日K增量补洞单测（2026-12-04）。

背景（生产事故）：`backfill` 原来「库里只要有行就盲拉 10 天」，调度中断 3 周后
只补最近 10 根，中间空洞永久留着 —— 250 日窗口里只有 222 根日K，恐贪分位/均线
全部失真。这里钉住两件事：
  ① 缺口按交易日历算（不是按行数存在与否）；
  ② 缺口大于增量窗口时，向数据源请求的根数要跟着变大。
"""
from __future__ import annotations

import pytest
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool

import src.db.session as dbs
from src.collectors import index_daily as idxd


def _trading_days_ago(n: int):
    """n 个交易日之前的日期（add_trading_days 只支持正向，测试里自己倒数）。"""
    from datetime import timedelta

    from src.core.trade_phase import cn_now
    from src.core.trading_calendar import is_trading_day

    d, cnt = cn_now().date(), 0
    while cnt < n:
        d -= timedelta(days=1)
        if is_trading_day(d):
            cnt += 1
    return d


@pytest.fixture()
def maker():
    eng = create_engine(
        "sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    with eng.begin() as conn:
        from src.web.migrations import _m165_app_jobs_table  # noqa: F401

        conn.execute(
            __import__("sqlalchemy").text(
                "CREATE TABLE index_daily ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "code VARCHAR(16), trade_date VARCHAR(10), open FLOAT, high FLOAT, low FLOAT, "
                "close FLOAT, prev_close FLOAT, volume FLOAT, amount FLOAT, name VARCHAR(64), "
                "market VARCHAR(8), source VARCHAR(24), captured_at FLOAT)"
            )
        )
    engine = eng
    return lambda: __import__("sqlalchemy.orm", fromlist=["sessionmaker"]).sessionmaker(bind=engine)()


def test_gap_counts_trading_days_not_rows(maker):
    """最新一根在 30 个自然日之前 → 缺口应是 20 个左右交易日，而不是 0。"""
    last = _trading_days_ago(15)
    with maker() as s:
        s.execute(
            __import__("sqlalchemy").text(
                "INSERT INTO index_daily (code, trade_date, close, volume, market, source) "
                "VALUES ('000001', :d, 3000, 1e9, 'CN', 'test')"
            ),
            {"d": last.isoformat()},
        )
        s.commit()
    gap = idxd._gap_trading_days("000001", market="CN", session_factory=maker)
    assert gap >= 14  # 15 个交易日前 → 缺口至少 14（不含当日不确定性）


def test_no_rows_means_no_gap(maker):
    assert idxd._gap_trading_days("399006", market="CN", session_factory=maker) == 0


def test_backfill_requests_enough_bars_to_fill_gap(maker, monkeypatch):
    """缺口 15+ 天时，请求根数必须超过默认增量 10，否则空洞补不上。"""
    last = _trading_days_ago(20)
    with maker() as s:
        s.execute(
            __import__("sqlalchemy").text(
                "INSERT INTO index_daily (code, trade_date, close, volume, market, source) "
                "VALUES ('000001', :d, 3000, 1e9, 'CN', 'test')"
            ),
            {"d": last.isoformat()},
        )
        s.commit()

    asked: list[int] = []

    def fake_fetch(code, market, n, _fn=None):
        asked.append(n)
        return []

    out = idxd.backfill(
        days=800,
        incremental_days=10,
        indices=[{"symbol": "000001", "name": "上证指数", "market": "CN"}],
        fetcher=fake_fetch,
        session_factory=maker,
    )
    assert asked, out
    assert asked[0] >= 20, f"缺口 20 个交易日却只请求了 {asked[0]} 根"
    assert asked[0] <= 800


def test_backfill_without_gap_uses_incremental(maker):
    """库里已是最新（今天）→ 只拉增量，不要把 800 根全量重写一遍。"""
    from src.core.trade_phase import cn_now

    today = cn_now().date().isoformat()
    with maker() as s:
        s.execute(
            __import__("sqlalchemy").text(
                "INSERT INTO index_daily (code, trade_date, close, volume, market, source) "
                "VALUES ('000001', :d, 3000, 1e9, 'CN', 'test')"
            ),
            {"d": today},
        )
        s.commit()

    asked: list[int] = []
    idxd.backfill(
        days=800,
        incremental_days=10,
        indices=[{"symbol": "000001", "name": "上证指数", "market": "CN"}],
        fetcher=lambda code, market, n, _fn=None: (asked.append(n), [])[1],
        session_factory=maker,
    )
    assert asked == [10]
