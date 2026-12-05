"""分指数恐贪（FG）合成指标 —— 纯计算层（2026-12-04）。

对标外部「A股情绪与资金看板」的 4 指数恐贪读数（上证/创业板/科创50/中证500）：
每个指数用**自身日 K** 衍生 5 个维度，各自在过去 250 个交易日里做滚动分位归一化，
再按固定权重合成 0-100 的读数。50 = 中性；越低越恐惧，越高越贪婪。

5 维与权重（对外公开口径，改动必须同步 UI 文案与本文件常量）::

    动量   momentum  30%   收盘价 60 日涨跌幅
    波动率 volatility 20%  近 20 日日收益标准差 **反向**（波动大 = 恐惧）
    趋势   trend     20%   收盘价对 60 日均线的偏离
    量能   energy    15%   成交量对 60 日均量的偏离
    乖离   bias      15%   收盘价对 20 日均线的偏离

**口径纪律（本文件即契约）**：
1. 分位只在**该指数自己的** trailing window 内算，不跨指数拼样本；窗口不足
   `min_samples` 时该维返回 `None`，合成值也返回 `None`，绝不补 0 或沿用旧值。
2. 任一维缺失 → 整体 `None`（禁止「有 4 维就先加权」这种把缺口吞掉的算法）。
3. 波动率是唯一反向维：其分位做 `100 - pct` 后才参与加权。
4. 量能优先取 `volume`，缺失时回落 `amount`（两者都是「成交活跃度」代理）；
   两者都缺失 → 该维 `None`。指数成交量单位不影响分位（单调变换不改变排名）。
5. 本模块不碰数据库、不联网、不读环境变量：入参就是已经取到的日 K 列表，
   便于单测与「同一份数据只算一次」的调用方复用。

调用方（web 层）负责取数（`src/collectors/index_daily.history`）与缓存。
"""

from __future__ import annotations

import statistics
from dataclasses import dataclass
from typing import Any, Iterable, Mapping, Sequence

#: 滚动分位窗口（交易日）。与外部看板同口径：相对过去一年排第几。
WINDOW = 250

#: 分位最少样本数：不足（新指数、刚回填）时返回 None 而不是拿 30 个点冒充一年分位。
MIN_SAMPLES = 120

#: 窗口覆盖率下限：最近 250 根日K必须覆盖 ≥95% 的应到交易日。
#: 为什么需要：库里的日K可能是**稀疏**的（调度中断后增量只补最近几天，
#: 中间空洞一直留着，实测生产窗口 250 日只有 222 根）。稀疏序列算出的分位/均线
#: 全是失真值，宁可显式「无数据」也不给一个看起来正常的错数字。
MIN_COVERAGE = 0.95

#: 分维权重，和为 1.0（单测钉子）。
WEIGHTS: tuple[tuple[str, float], ...] = (
    ("momentum", 0.30),
    ("volatility", 0.20),
    ("trend", 0.20),
    ("energy", 0.15),
    ("bias", 0.15),
)

#: 反向维（值越大越恐惧）。只有波动率。
INVERTED: frozenset[str] = frozenset({"volatility"})

#: 分维中文名（UI / AI 一律用这张表，别各写一份）。
DIM_LABELS: Mapping[str, str] = {
    "momentum": "动量",
    "volatility": "波动率(反)",
    "trend": "趋势",
    "energy": "量能",
    "bias": "乖离",
}

#: 各维定义的人话说明（出口文案同源，防止页面和接口说法不一致）。
DIM_DEFINITIONS: Mapping[str, str] = {
    "momentum": "收盘价 60 日涨跌幅，在过去 250 交易日的分位",
    "volatility": "近 20 日日收益标准差，分位后取反（波动越大越恐惧）",
    "trend": "收盘价相对 60 日均线的偏离，在过去 250 交易日的分位",
    "energy": "成交量（缺失时用成交额）相对 60 日均量的偏离，在过去 250 交易日的分位",
    "bias": "收盘价相对 20 日均线的偏离，在过去 250 交易日的分位",
}

#: 情绪区间上下界（左闭右开）；`<=20` 极度恐惧、`<=40` 恐惧、`<=60` 中性、
#: `<=80` 贪婪、其余极度贪婪。20.0 落「极度恐惧」是刻意的（外部看板同档）。
REGIME_BANDS: tuple[tuple[float, str], ...] = (
    (20.0, "极度恐惧"),
    (40.0, "恐惧"),
    (60.0, "中性"),
    (80.0, "贪婪"),
)
REGIME_TOP = "极度贪婪"

#: 口径说明：随每个响应返回，前端与 AI 直接展示，不许各改一版。
CALIBER = (
    "口径：各指数自身日K衍生5维（动量30% / 波动率反20% / 趋势20% / 量能15% / 乖离15%），"
    "每维在过去250交易日做滚动分位归一化，加权合成0-100；50=中性。"
    "分位窗口不足120个交易日不计算（显式无数据，不补0）。"
)

MOM_WINDOW = 60
VOL_WINDOW = 20
TREND_WINDOW = 60
ENERGY_WINDOW = 60
BIAS_WINDOW = 20

#: FG 看板覆盖的指数。只放「有连续日K、可算 250 日分位」的宽基指数。
#: 与 `src/core/index_codes.py` 的代码表保持同源（单测校验）。
FG_UNIVERSE: tuple[dict[str, str], ...] = (
    {"symbol": "000001", "name": "上证指数", "short": "上证"},
    {"symbol": "399006", "name": "创业板指", "short": "创业板"},
    {"symbol": "000688", "name": "科创50", "short": "科创50"},
    {"symbol": "000905", "name": "中证500", "short": "中证500"},
)


def regime_of(value: float | None) -> str | None:
    """读数 → 情绪档位。None 原样返回（无数据不猜档位）。"""
    if value is None:
        return None
    for upper, label in REGIME_BANDS:
        if value <= upper:
            return label
    return REGIME_TOP


def _ma(values: Sequence[float], window: int, end: int) -> float | None:
    """`values[end-window+1 : end+1]` 的均值；样本不足返回 None。"""
    if end - window + 1 < 0:
        return None
    chunk = values[end - window + 1 : end + 1]
    if len(chunk) < window or any(v is None for v in chunk):
        return None
    return sum(chunk) / window


def _pct_rank(window_values: Sequence[float], value: float) -> float | None:
    """value 在 window_values 内的分位（0-100，含端点）。空窗口返回 None。"""
    if not window_values:
        return None
    n = len(window_values)
    below = sum(1 for v in window_values if v <= value)
    return 100.0 * below / n


def _rolling_percentiles(raw: Sequence[float | None], window: int, min_samples: int) -> list[float | None]:
    """逐点算「本点在过去 window 个点里的分位」，用滑动有序窗口 O(n·w) → O(n·log w)。

    实现：维护一个升序列表（只装非 None 值），进一个出一个；分位用 `bisect_right`
    数「≤ 本点」的个数。800 根日K × 5 维 × 4 指数一次 `latest` 原本要 ~4s，
    现在毫秒级（调用方仍有 10 分钟缓存，这是兜底性能）。
    """
    from bisect import bisect_left, bisect_right, insort

    out: list[float | None] = []
    win: list[float] = []
    for i, value in enumerate(raw):
        if value is not None:
            insort(win, value)
        if i - window >= 0:
            old = raw[i - window]
            if old is not None:
                pos = bisect_left(win, old)
                if pos < len(win) and win[pos] == old:
                    win.pop(pos)
        if value is None or len(win) < min_samples:
            out.append(None)
            continue
        out.append(100.0 * bisect_right(win, value) / len(win))
    return out


def _series(bars: Sequence[Mapping[str, Any]], key: str) -> list[float | None]:
    """按 key 取正数序列；缺失/非数值/<=0 记 None（指数价格为 0 只可能是坏行）。"""
    out: list[float | None] = []
    for b in bars:
        v = b.get(key)
        try:
            f = float(v) if v is not None else None
        except (TypeError, ValueError):
            f = None
        out.append(f if (f is not None and f > 0) else None)
    return out


def _momentum_raw(close: Sequence[float | None]) -> list[float | None]:
    out: list[float | None] = []
    for i, c in enumerate(close):
        base = close[i - MOM_WINDOW] if i >= MOM_WINDOW else None
        out.append(None if (c is None or base is None) else c / base - 1.0)
    return out


def _volatility_raw(close: Sequence[float | None]) -> list[float | None]:
    rets: list[float | None] = [None]
    for i in range(1, len(close)):
        a, b = close[i], close[i - 1]
        rets.append(None if (a is None or b is None) else a / b - 1.0)
    out: list[float | None] = []
    for i in range(len(close)):
        if i + 1 < VOL_WINDOW:
            out.append(None)
            continue
        chunk = [r for r in rets[i - VOL_WINDOW + 1 : i + 1] if r is not None]
        out.append(statistics.pstdev(chunk) if len(chunk) >= VOL_WINDOW - 3 else None)
    return out


def _trend_raw(close: Sequence[float | None]) -> list[float | None]:
    out: list[float | None] = []
    for i, c in enumerate(close):
        m = _ma(close, TREND_WINDOW, i)  # type: ignore[arg-type]
        out.append(None if (c is None or not m) else c / m - 1.0)
    return out


def _energy_raw(bars: Sequence[Mapping[str, Any]]) -> list[float | None]:
    vol = _series(bars, "volume")
    if not any(v is not None for v in vol):
        vol = _series(bars, "amount")
    out: list[float | None] = []
    for i, v in enumerate(vol):
        m = _ma(vol, ENERGY_WINDOW, i)  # type: ignore[arg-type]
        out.append(None if (v is None or not m) else v / m)
    return out


def _bias_raw(close: Sequence[float | None]) -> list[float | None]:
    out: list[float | None] = []
    for i, c in enumerate(close):
        m = _ma(close, BIAS_WINDOW, i)  # type: ignore[arg-type]
        out.append(None if (c is None or not m) else c / m - 1.0)
    return out


def _weighted(pcts: Mapping[str, float | None]) -> float | None:
    """5 维分位加权合成。任一维为 None → None（不吞缺口）。"""
    total = 0.0
    for key, weight in WEIGHTS:
        pct = pcts.get(key)
        if pct is None:
            return None
        total += (100.0 - pct if key in INVERTED else pct) * weight
    return total


@dataclass(frozen=True)
class FgPoint:
    """某指数某交易日的 FG 读数。`value is None` 表示该日窗口不足，不是 0。"""

    trade_date: str
    value: float | None
    pcts: Mapping[str, float | None]

    def as_dict(self) -> dict[str, Any]:
        return {
            "trade_date": self.trade_date,
            "value": None if self.value is None else round(self.value, 1),
            "regime": regime_of(self.value),
            "components": {
                key: {
                    "label": DIM_LABELS[key],
                    "weight": weight,
                    "pct": None if self.pcts.get(key) is None else round(self.pcts[key], 1),  # type: ignore[index]
                }
                for key, weight in WEIGHTS
            },
        }


def compute_series(
    bars: Sequence[Mapping[str, Any]],
    *,
    window: int = WINDOW,
    min_samples: int = MIN_SAMPLES,
) -> list[FgPoint]:
    """整段日 K → 逐日 FG 序列（升序）。

    `bars` 必须按交易日期升序，字段：`trade_date`、`close`、`volume`（或 `amount`）。
    缺 `close` 的行会让该日及依赖它的窗口返回 None —— 这是数据问题，不做插值。
    """
    if not bars:
        return []
    close = _series(bars, "close")
    raw = {
        "momentum": _momentum_raw(close),
        "volatility": _volatility_raw(close),
        "trend": _trend_raw(close),
        "energy": _energy_raw(bars),
        "bias": _bias_raw(close),
    }
    pcts = {key: _rolling_percentiles(ser, window, min_samples) for key, ser in raw.items()}
    out: list[FgPoint] = []
    for i, bar in enumerate(bars):
        day_pcts = {key: pcts[key][i] for key in raw}
        out.append(
            FgPoint(
                trade_date=str(bar.get("trade_date") or "")[:10],
                value=_weighted(day_pcts),
                pcts=day_pcts,
            )
        )
    return out


def latest(bars: Sequence[Mapping[str, Any]], **kwargs: Any) -> FgPoint | None:
    """最新一日的 FG 点；无数据返回 None（调用方据此写「无数据」）。"""
    series = compute_series(bars, **kwargs)
    return series[-1] if series else None


def window_coverage(bars: Sequence[Mapping[str, Any]], *, window: int = WINDOW) -> dict[str, Any]:
    """最近 `window` 根日K对「应到交易日」的覆盖率（用 A 股交易日历）。

    `checked=False` 表示日历不可用/样本太少，无法判定 —— 调用方不要把「判不了」
    当成「覆盖良好」。`ratio` 为 None 时同样不可用于放行。
    """
    out: dict[str, Any] = {"checked": False, "covered": 0, "expected": 0, "ratio": None, "missing_sample": []}
    slice_ = [b for b in bars[-window:] if b.get("close") is not None]
    dates = sorted({str(b.get("trade_date") or "")[:10] for b in slice_ if b.get("trade_date")})
    if len(dates) < 2:
        return out
    try:
        from src.core.trading_calendar import trading_days_between

        first, last = dates[0], dates[-1]
        # trading_days_between 是开区间 (first, last] → 首根自己补 1
        expected = int(trading_days_between(first, last, inclusive=True)) + 1
    except Exception:  # noqa: BLE001 - 日历不可用 → checked=False, 不阻断
        return out
    if expected <= 0:
        return out
    covered = len(dates)
    out.update(
        {
            "checked": True,
            "covered": covered,
            "expected": expected,
            "ratio": round(covered / expected, 4),
            "first": dates[0],
            "last": dates[-1],
        }
    )
    return out


#: 杠杆资金激进度：两融余额的 20 交易日变化率，再取 250 日分位（0-100）。
LEVERAGE_WINDOW = 20
LEVERAGE_LABELS: tuple[tuple[float, str], ...] = (
    (20.0, "去杠杆"),
    (40.0, "温和收缩"),
    (60.0, "平稳"),
    (80.0, "加杠杆"),
)
LEVERAGE_TOP = "激进加杠杆"


def leverage_score(margins: Sequence[tuple[str, float | None]]) -> dict[str, Any]:
    """两融余额序列 → 「激进度」0-100 + 档位。

    `margins` 是 [(trade_date, 融资余额+融券余额 或 单一余额)] 升序。
    口径：先算 `LEVERAGE_WINDOW` 个交易日的变化率（与自身 N 日前比），
    再取该变化率在过去 `WINDOW` 个交易日内的分位 —— 分位高=这段杠杆扩张比过去一年更猛。
    样本不足（<MIN_SAMPLES）→ `value=None` + `reason`，不补 0、不外推。
    """
    clean = [(str(d)[:10], float(v)) for d, v in margins if v is not None]
    out: dict[str, Any] = {
        "value": None,
        "label": None,
        "chg_n": None,
        "chg_n_pct": None,
        "coverage": {"checked": False, "covered": len(clean), "expected": None, "ratio": None},
        "reason": None,
    }
    if len(clean) < LEVERAGE_WINDOW + 1:
        out["reason"] = f"两融序列不足（需>{LEVERAGE_WINDOW}个交易日，当前{len(clean)}）"
        return out
    last_date, last_val = clean[-1]
    prev_date, prev_val = clean[-(LEVERAGE_WINDOW + 1)]
    if prev_val == 0:
        out["reason"] = "两融基准日为 0，变化率不可算"
        return out
    chg = last_val / prev_val - 1.0
    hist = []
    for i in range(LEVERAGE_WINDOW, len(clean)):
        base = clean[i - LEVERAGE_WINDOW][1]
        if base:
            hist.append((clean[i][0], clean[i][1] / base - 1.0))
    pct = _rolling_percentiles([v for _, v in hist], WINDOW, MIN_SAMPLES)
    value = pct[-1] if pct else None
    out.update(
        {
            "as_of": last_date,
            "balance": round(last_val, 2),
            "base_date": prev_date,
            "chg_n": LEVERAGE_WINDOW,
            "chg_n_pct": round(chg * 100.0, 2),
            "value": None if value is None else round(value, 1),
            "label": None if value is None else leverage_label(value),
        }
    )
    if value is None:
        out["reason"] = f"分位样本不足（需≥{MIN_SAMPLES}个交易日的变化率，当前{len(hist)}）"
    return out


def leverage_label(value: float | None) -> str | None:
    """激进度 → 档位文案（纯函数，UI 与接口同源）。"""
    if value is None:
        return None
    for upper, label in LEVERAGE_LABELS:
        if value <= upper:
            return label
    return LEVERAGE_TOP


def divergence(values: Iterable[float | None]) -> dict[str, Any] | None:
    """多指数读数分化：最强/最弱/极差。有效样本 < 2 → None（不拿单点算分化）。"""
    valid = [v for v in values if v is not None]
    if len(valid) < 2:
        return None
    hi, lo = max(valid), min(valid)
    return {"max": round(hi, 1), "min": round(lo, 1), "spread": round(hi - lo, 1)}


__all__ = [
    "CALIBER",
    "LEVERAGE_WINDOW",
    "MIN_COVERAGE",
    "leverage_label",
    "leverage_score",
    "window_coverage",
    "DIM_DEFINITIONS",
    "DIM_LABELS",
    "FG_UNIVERSE",
    "FgPoint",
    "MIN_SAMPLES",
    "REGIME_BANDS",
    "REGIME_TOP",
    "WEIGHTS",
    "WINDOW",
    "compute_series",
    "divergence",
    "latest",
    "regime_of",
]
