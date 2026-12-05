"""ETF 每日成交额（250 日分位 / 连续放量天数）单测（2026-12-05）。

只测口径与幂等，不联网：
 ① upsert 幂等（同一天重跑不炸、不重复）；
 ② amount 缺失写 NULL 不写 0；
 ③ 分位用**本表实际覆盖**的窗口，样本不足 → None + reason（不拿 30 天冒充一年）；
 ④ 连续放量天数按「逐日 vs 前 20 日均值」往回数，断了就停。
"""
from __future__ import annotations

import pytest
import sqlalchemy as sa
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from src.core import etf_amount_store as store
from src.web.migrations import _m255_etf_daily_amount


@pytest.fixture()
def maker():
    eng = create_engine(
        "sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    with eng.begin() as conn:
        _m255_etf_daily_amount(conn)
    return sessionmaker(bind=eng)


class _Bar:
    def __init__(self, date: str, close: float, amount: float | None):
        self.date = date
        self.close = close
        self.amount = amount


def test_sync_upsert_is_idempotent_and_keeps_null(maker):
    bars = [_Bar("2026-12-04", 4.0, 1.2e9), _Bar("2026-12-03", 4.0, None)]
    for _ in range(2):  # 重跑两次
        out = store.sync(days=400, codes=["510300"], fetcher=lambda _s, _d: bars, session_factory=maker)
        assert out["ok"] is True and out["rows"] == 2
    with maker() as s:
        rows = s.execute(
            sa.text("SELECT trade_date, amount_yi FROM etf_daily_amount WHERE etf_code='510300' ORDER BY trade_date")
        ).fetchall()
    assert len(rows) == 2  # 幂等：不重复
    assert rows[0][1] is None  # 缺失保持 NULL，不是 0
    assert rows[1][1] == pytest.approx(12.0)  # 1.2e9 元 = 12 亿


def test_sync_reports_failure_per_code(maker):
    def boom(_s, _d):
        raise RuntimeError("上游挂了")

    out = store.sync(days=400, codes=["510300"], fetcher=boom, session_factory=maker)
    assert out["ok"] is False
    assert out["failed"] == 1
    assert "上游挂了" in out["details"][0]["error"]


def test_stats_percentile_and_streak(maker):
    """40 天横盘 + 最后 3 天放量 → 分位应接近 100，连续放量=3。"""
    codes = ["510300"]
    special = {"510300"}
    with maker() as s:
        for code in ("510300", "510310"):
            for i in range(200):
                day = f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}"
                # 常量序列的分位会退化成「全员并列 = 100」（浮点无差异），
                # 所以对照组的成交额必须带真实波动，否则测的是并列逻辑不是分位。
                amount = 10.0 + ((i * 7) % 13)
                if code in special:
                    # 放量组：前 197 天恒低、最后 3 天恒高 → 连续放量天数确定等于 3
                    amount = 5.0 if i < 197 else 30.0
                s.execute(
                    sa.text(
                        "INSERT INTO etf_daily_amount (etf_code, trade_date, amount_yi, close, source, updated_at) "
                        "VALUES (:c, :d, :a, 4.0, 'test', CURRENT_TIMESTAMP)"
                    ),
                    {"c": code, "d": day, "a": amount},
                )
        s.commit()

    # 只统计篮子里的代码：把篮子改成这两只，避免其它 18 只空样本干扰断言
    orig = store.basket
    store.basket = lambda: [("510300", "沪深300ETF华泰柏瑞", "沪深300"), ("510310", "沪深300ETF易方达", "沪深300")]
    try:
        out = store.per_etf_stats(days=200, session_factory=maker)
    finally:
        store.basket = orig

    hot = next(i for i in out["items"] if i["code"] == "510300")
    flat = next(i for i in out["items"] if i["code"] == "510310")
    assert hot["pct_250"] > 95
    assert hot["consecutive_up"] == 3
    assert flat["pct_250"] is not None and flat["pct_250"] < 95  # 对照组不该也顶到 100


def test_stats_insufficient_samples_explains(maker):
    with maker() as s:
        for i in range(5):
            s.execute(
                sa.text(
                    "INSERT INTO etf_daily_amount (etf_code, trade_date, amount_yi, close, source, updated_at) "
                    "VALUES ('510300', :d, 1.0, 4.0, 'test', CURRENT_TIMESTAMP)"
                ),
                {"d": f"2026-12-0{i + 1}"},
            )
        s.commit()
    orig = store.basket
    store.basket = lambda: [("510300", "沪深300ETF华泰柏瑞", "沪深300")]
    try:
        out = store.per_etf_stats(session_factory=maker)
    finally:
        store.basket = orig
    item = out["items"][0]
    assert item["pct_250"] is None
    assert "样本不足" in (item["reason"] or "")


def test_secid_handles_exchange_suffix():
    """`ETF_BASKET` 的代码带后缀（510300.SH）；直接拼会得到 `1.510300.SH`，
    东财直接断连 —— 实测 20 只全军覆没（2026-12-05 第一版上线后即踩到）。"""
    assert store.secid_of("510300.SH") == "1.510300"
    assert store.secid_of("159919.SZ") == "0.159919"
    # 不带后缀时按代码判市
    assert store.secid_of("510300") == "1.510300"
    assert store.secid_of("159919") == "0.159919"


def test_sync_accepts_tq_dict_bars_and_keeps_source(maker):
    """TQ 日线返回 dict（Amount 万元已换算成 amount_yi 亿元），source 必须照实落库。"""
    bars = [
        {"date": "2026-12-04", "close": 4.1, "amount_yi": 120.66, "source": "tq"},
        {"date": "2026-12-03", "close": 4.1, "amount_yi": None, "source": "tq"},
    ]
    out = store.sync(days=400, codes=["510300.SH"], fetcher=lambda _c, _d: bars, session_factory=maker)
    assert out["ok"] is True and out["rows"] == 2
    with maker() as s:
        rows = s.execute(
            sa.text("SELECT trade_date, amount_yi, source FROM etf_daily_amount ORDER BY trade_date")
        ).fetchall()
    assert rows[0][1] is None and rows[0][2] == "tq"  # 缺失保持 NULL
    assert rows[1][1] == pytest.approx(120.66)


def test_fetch_tq_daily_coerces_string_numbers(monkeypatch):
    """TQ 的数字全是字符串，不 coerce 会全落成 None（实测第一批 20 只全空）。"""
    node = {
        "510300.SH": {
            "Date": ["20261204", "20261203"],
            "Amount": ["1321787.38", ""],
            "Close": ["4.183", "4.159"],
        }
    }
    monkeypatch.setattr(
        "marketdata.vendors.tq.tq_rpc", lambda *a, **k: node, raising=True
    )
    bars = store.fetch_tq_daily("510300.SH", 5)
    assert bars[0]["date"] == "2026-12-03" and bars[1]["date"] == "2026-12-04"
    assert bars[1]["amount_yi"] == pytest.approx(132.178738)
    assert bars[1]["close"] == pytest.approx(4.183)
    assert bars[0]["amount_yi"] is None  # 空串 → None，不是 0


def test_norm_date_handles_tq_and_eastmoney_formats():
    assert store._norm_date("20251204") == "2025-12-04"
    assert store._norm_date("2025-12-04") == "2025-12-04"
    assert store._norm_date("") == ""
    assert store._norm_date("bad") == ""


def test_sync_passes_raw_code_not_secid(maker):
    """sync 必须把原始代码（510300.SH）交给 fetcher；早前传 secid 让 TQ 查不到、
    东财兜底再把 1.510300 二次转成 0.1，20 只全灭（2026-12-05 实测）。"""
    seen: list[str] = []

    def spy(code, days):
        seen.append(code)
        return [{"date": "2026-12-04", "close": 4.1, "amount_yi": 100.0, "source": "tq"}]

    store.sync(days=10, codes=["510300.SH"], fetcher=spy, session_factory=maker)
    assert seen == ["510300.SH"]
