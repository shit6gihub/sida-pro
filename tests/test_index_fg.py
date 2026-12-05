"""分指数恐贪（FG）计算与接口单测（2026-12-04）。

只测口径，不联网、不连库：`_load_bars` 一律 monkeypatch 成合成日K。
重点钉子：
  ① 权重和为 1、5 维齐全；
  ② 窗口不足 → None（不是 0），且接口用 `reason` 表达；
  ③ 反向维（波动率）真的反向；
  ④ 任一维缺失 → 整体 None（不吞缺口）；
  ⑤ 分档边界与外部看板一致（20.0 落「极度恐惧」）。
"""
from __future__ import annotations

from datetime import date

import math

import pytest

from src.core import index_fg


def _bars(closes: list[float], *, volumes: list[float] | None = None, start_day: int = 1) -> list[dict]:
    """合成日K：日期用 2024-01-01 起的连续自然日（计算不依赖交易日历）。"""
    out = []
    for i, c in enumerate(closes):
        day = start_day + i
        out.append(
            {
                "trade_date": f"{2024 + day // 360:04d}-{(day // 30) % 12 + 1:02d}-{day % 28 + 1:02d}",
                "open": c,
                "high": c,
                "low": c,
                "close": c,
                "volume": (volumes[i] if volumes else 1000.0),
            }
        )
    return out


def _trend_closes(n: int = 400, daily: float = 0.002, base: float = 3000.0, wobble: float = 0.0) -> list[float]:
    """单边上涨序列。`wobble>0` 时叠一个确定性锯齿**制造真实方差** ——

    纯几何序列的 `close/MA60` 是常数，分位会退化成「全员并列」，排名只由浮点尾数决定
    （CI 上 trend 分位落到 28.0，本地却是 100）。任何「某维分位应该高」的断言都必须
    喂有方差的输入，否则测的是浮点噪声而不是口径。
    """
    return [
        base * (1 + daily) ** i * (1 + wobble * (1 if i % 2 else -1))
        for i in range(n)
    ]


def test_weights_sum_to_one_and_cover_five_dims():
    total = sum(w for _, w in index_fg.WEIGHTS)
    assert math.isclose(total, 1.0, abs_tol=1e-9)
    assert [k for k, _ in index_fg.WEIGHTS] == ["momentum", "volatility", "trend", "energy", "bias"]
    assert set(index_fg.DIM_LABELS) == {k for k, _ in index_fg.WEIGHTS}
    assert index_fg.INVERTED == {"volatility"}


@pytest.mark.parametrize(
    "value,label",
    [
        (0.0, "极度恐惧"),
        (20.0, "极度恐惧"),
        (20.1, "恐惧"),
        (40.0, "恐惧"),
        (48.2, "中性"),
        (60.0, "中性"),
        (60.1, "贪婪"),
        (80.0, "贪婪"),
        (80.1, "极度贪婪"),
        (100.0, "极度贪婪"),
    ],
)
def test_regime_bands(value, label):
    assert index_fg.regime_of(value) == label


def test_regime_none_stays_none():
    assert index_fg.regime_of(None) is None


def test_insufficient_history_returns_none_not_zero():
    bars = _bars(_trend_closes(80))
    series = index_fg.compute_series(bars)
    assert len(series) == 80
    # 80 根 < MIN_SAMPLES，全部是 None —— 不能拿 79 个点冒充一年分位
    assert all(p.value is None for p in series)
    assert all(p.pcts["momentum"] is None for p in series)


def test_full_history_produces_value_in_range():
    series = index_fg.compute_series(_bars(_trend_closes(400, wobble=0.01)))
    last = series[-1]
    assert last.value is not None
    assert 0.0 <= last.value <= 100.0
    assert all(last.pcts[k] is not None for k in ("momentum", "trend", "energy", "bias"))
    # 单边上涨 → 动量在分位高端（趋势维在锯齿路径上不保证高分位，不断言方向）
    assert last.pcts["momentum"] > 60


def test_volatility_is_inverted():
    """同一条上涨路径，末尾波动放大的那组应拿到更高的波动分位、更低的读数。"""
    import random

    rnd = random.Random(7)
    calm, wild = [], []
    px = 3000.0
    for i in range(400):
        px *= 1.0008 * (1 + rnd.uniform(-0.002, 0.002))
        calm.append(px)
        spike = 1 + (rnd.uniform(0.015, 0.03) * (1 if i % 2 else -1)) if i >= 380 else 0.0
        wild.append(px * (1 + spike))
    calm_last = index_fg.compute_series(_bars(calm))[-1]
    wild_last = index_fg.compute_series(_bars(wild))[-1]
    assert calm_last.pcts["volatility"] < wild_last.pcts["volatility"]
    # 反向维：波动分位越高，实际参与加权的贡献越低
    assert (100 - calm_last.pcts["volatility"]) > (100 - wild_last.pcts["volatility"])


def test_value_is_exact_weighted_sum_with_vol_inverted():
    """合成值 = Σ 分位×权重，波动维取 (100-分位)；不许有隐藏变换。"""
    last = index_fg.compute_series(_bars(_trend_closes(400)))[-1]
    expect = 0.0
    for key, weight in index_fg.WEIGHTS:
        pct = last.pcts[key]
        expect += ((100 - pct) if key in index_fg.INVERTED else pct) * weight
    assert math.isclose(last.value, expect, abs_tol=1e-9)


def test_missing_dimension_makes_value_none():
    """没有成交量也没有成交额 → 量能维不可得 ⇒ 整体 None（不吞缺口）。"""
    bars = _bars(_trend_closes(400))
    for b in bars:
        b.pop("volume", None)
    series = index_fg.compute_series(bars)
    assert series[-1].pcts["energy"] is None
    assert series[-1].value is None


def test_amount_fallback_for_energy():
    bars = _bars(_trend_closes(400))
    for i, b in enumerate(bars):
        b.pop("volume", None)
        b["amount"] = 1e8 * (1 + (i % 7))
    series = index_fg.compute_series(bars)
    assert series[-1].pcts["energy"] is not None
    assert series[-1].value is not None


def test_bad_close_row_poisons_only_its_window():
    bars = _bars(_trend_closes(400))
    bars[-1]["close"] = None
    series = index_fg.compute_series(bars)
    assert series[-1].value is None  # 当日不可算
    assert series[-2].value is not None  # 前一日不受影响


def test_divergence_requires_two_valid_points():
    assert index_fg.divergence([None, 32.9]) is None
    assert index_fg.divergence([None, None]) is None
    out = index_fg.divergence([32.9, 20.0, 48.2, 26.8])
    assert out == {"max": 48.2, "min": 20.0, "spread": 28.2}


def test_fg_universe_is_known_index_codes():
    from src.core.index_codes import INDEX_CODES, INDEX_EXCHANGE

    for item in index_fg.FG_UNIVERSE:
        assert item["symbol"] in INDEX_CODES
        assert item["symbol"] in INDEX_EXCHANGE


def test_api_latest_shape_and_null_semantics(monkeypatch):
    from src.web.api import index_fg as api

    monkeypatch.setattr(api, "_load_bars", lambda symbol: _bars(_trend_closes(400)))
    monkeypatch.setattr(api, "_payload", lambda symbol: api._fetch_payload(symbol))
    out = api.fg_latest()
    assert out["window"] == index_fg.WINDOW
    assert len(out["items"]) == len(index_fg.FG_UNIVERSE)
    assert all(it["value"] is not None for it in out["items"])
    assert out["divergence"] is not None
    assert out["weights"][0]["key"] == "momentum"


def test_api_latest_without_data_is_explicit(monkeypatch):
    from src.web.api import index_fg as api

    monkeypatch.setattr(api, "_load_bars", lambda symbol: [])
    monkeypatch.setattr(api, "_payload", lambda symbol: api._fetch_payload(symbol))
    out = api.fg_latest()
    for it in out["items"]:
        assert it["value"] is None
        assert it["reason"]
        assert it["bars"] == 0
    assert out["divergence"] is None


def test_api_components_rejects_unknown_symbol(monkeypatch):
    from fastapi import HTTPException

    from src.web.api import index_fg as api

    monkeypatch.setattr(api, "_load_bars", lambda symbol: _bars(_trend_closes(400)))
    monkeypatch.setattr(api, "_payload", lambda symbol: api._fetch_payload(symbol))
    with pytest.raises(HTTPException) as ei:
        api.fg_components(symbol="399999")
    assert ei.value.status_code == 400


def test_api_components_returns_five_dims(monkeypatch):
    from src.web.api import index_fg as api

    monkeypatch.setattr(api, "_load_bars", lambda symbol: _bars(_trend_closes(400)))
    monkeypatch.setattr(api, "_payload", lambda symbol: api._fetch_payload(symbol))
    out = api.fg_components(symbol="000001")
    assert out["available"] is True
    assert len(out["dims"]) == 5
    assert all(d["definition"] for d in out["dims"])
    assert out["prev"] is not None


def test_api_series_rejects_unknown_symbol(monkeypatch):
    from fastapi import HTTPException

    from src.web.api import index_fg as api

    with pytest.raises(HTTPException) as ei:
        api.fg_series(symbol="HSI", days=30)
    assert ei.value.status_code == 400


def test_rolling_percentile_matches_bruteforce():
    """滑动有序窗口的分位必须与暴力遍历完全一致（含 None 与并列值）。"""
    import random

    rnd = random.Random(11)
    raw = [None if rnd.random() < 0.12 else round(rnd.uniform(-1, 1), 3) for _ in range(120)]
    got = index_fg._rolling_percentiles(raw, window=30, min_samples=10)
    for i, value in enumerate(raw):
        chunk = [v for v in raw[max(0, i - 30 + 1) : i + 1] if v is not None]
        if value is None or len(chunk) < 10:
            assert got[i] is None
            continue
        expect = 100.0 * sum(1 for v in chunk if v <= value) / len(chunk)
        assert math.isclose(got[i], expect, abs_tol=1e-9), (i, got[i], expect)


def _td_bars(n: int = 400, start: int = 400) -> list[dict]:
    """按**真实交易日历**生成 n 根连续日K（覆盖率判定要用日历，不能编日期）。"""
    from datetime import timedelta

    from src.core.trade_phase import cn_now
    from src.core.trading_calendar import is_trading_day

    days, d = [], cn_now().date()
    while len(days) < start:
        if is_trading_day(d):
            days.append(d)
        d -= timedelta(days=1)
    days = list(reversed(days[-n:]))
    out = []
    px = 3000.0
    for i, d in enumerate(days):
        px *= 1.0008
        out.append(
            {"trade_date": d.isoformat(), "open": px, "high": px, "low": px, "close": px, "volume": 1e9}
        )
    return out


def test_window_coverage_full_series_is_one():
    cov = index_fg.window_coverage(_td_bars(400))
    assert cov["checked"] is True
    assert cov["ratio"] is not None and cov["ratio"] >= 0.99


def test_window_coverage_detects_holes():
    """抽掉窗口内 20% 的交易日 → 覆盖率必须掉到 0.95 以下（生产事故的同款形状）。"""
    bars = _td_bars(400)
    sparse = [b for i, b in enumerate(bars) if i % 5 != 0]
    cov = index_fg.window_coverage(sparse)
    assert cov["covered"] < cov["expected"]
    assert cov["ratio"] is not None and cov["ratio"] < index_fg.MIN_COVERAGE


def test_api_gates_value_when_window_is_sparse(monkeypatch):
    """稀疏窗口下宁可不出数：value/regime 置 None，reason 说明覆盖率不足。"""
    from src.web.api import index_fg as api

    bars = _td_bars(400)
    sparse = [b for i, b in enumerate(bars) if i % 5 != 0]
    monkeypatch.setattr(api, "_load_bars", lambda symbol: sparse)
    monkeypatch.setattr(api, "_payload", lambda symbol: api._fetch_payload(symbol))
    out = api.fg_components(symbol="000001")
    assert out["available"] is False
    assert "覆盖率" in (out["reason"] or "")
    latest = api.fg_latest()
    for it in latest["items"]:
        assert it["value"] is None
        assert "覆盖率" in (it["reason"] or "")
        assert it["coverage"]["ratio"] < index_fg.MIN_COVERAGE


def test_api_keeps_value_when_window_is_complete(monkeypatch):
    from src.web.api import index_fg as api

    bars = _td_bars(400)
    monkeypatch.setattr(api, "_load_bars", lambda symbol: bars)
    monkeypatch.setattr(api, "_payload", lambda symbol: api._fetch_payload(symbol))
    out = api.fg_latest()
    for it in out["items"]:
        assert it["value"] is not None
        assert it["reason"] is None
        assert it["coverage"]["ratio"] >= index_fg.MIN_COVERAGE


def test_leverage_label_thresholds():
    from src.core.index_fg import leverage_label

    assert leverage_label(10) == "去杠杆"
    assert leverage_label(30) == "温和收缩"
    assert leverage_label(50) == "平稳"
    assert leverage_label(70) == "加杠杆"
    assert leverage_label(95) == "激进加杠杆"
    assert leverage_label(None) is None


def test_leverage_score_needs_history():
    from src.core.index_fg import leverage_score

    out = leverage_score([(f"2026-01-{i:02d}", 100.0 + i) for i in range(1, 10)])
    assert out["value"] is None and "不足" in (out["reason"] or "")


def test_leverage_score_recent_surge_scores_high():
    """口径是「变化率的分位」：横盘一年后最后 20 日猛加杠杆 → 分位应接近 100。

    （注意：线性匀速上升的变化率本身是**递减**的，分位反而低 —— 所以测「近端激增」，
    不是测「一直在涨」。）
    """
    from src.core.index_fg import leverage_score

    seq = [(f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", 1000.0) for i in range(280)]
    seq += [(f"2026-{(i // 28) + 11:02d}-{(i % 28) + 1:02d}", 1000.0 * (1 + 0.01 * (i + 1))) for i in range(20)]
    out = leverage_score(seq)
    assert out["value"] is not None and out["value"] > 90
    assert out["chg_n_pct"] is not None and out["chg_n_pct"] > 15


def test_leverage_score_steady_growth_is_not_high():
    """匀速扩张不算「激进」：变化率逐年走低，分位应偏低（防「只要在涨就报激进」）。"""
    from src.core.index_fg import leverage_score

    seq = [(f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}", 1000.0 + i * 5) for i in range(300)]
    out = leverage_score(seq)
    assert out["value"] is not None and out["value"] < 50


def test_iso_date_normalizes_tq_and_iso():
    from src.web.api.index_fg import _iso_date

    assert _iso_date("20260922") == "2026-09-22"
    assert _iso_date("2026-09-22") == "2026-09-22"
    assert _iso_date(date(2026, 9, 22)) == "2026-09-22"
    assert _iso_date("") is None
    assert _iso_date(None) is None
