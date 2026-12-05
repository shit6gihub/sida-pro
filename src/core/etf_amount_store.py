"""ETF 每日成交额：同步 + 「250 日分位 / 连续放量天数」（2026-12-05）。

为什么单独一张表：`klines` 只有 volume 没有 amount，`etf_minute_flow` 只覆盖上线以来的
几十个交易日 —— 都不够算「这只 ETF 今天的成交额在过去一年里算不算异常」。
东财日K自带 f57 成交额，按 (etf_code, trade_date) 落 `etf_daily_amount`，收盘后增量 upsert。

口径（与 ETF 页其它口径一致的硬约束）：
- `amount_yi` 单位**亿元**（源端元 ÷1e8）；缺失记 NULL，**绝不写 0**；
- 分位 = 最新值在本表**实际覆盖**的最近 `WINDOW` 个交易日里的分位；不足 `MIN_SAMPLES`
  返回 None + reason（不拿 30 天冒充一年）；
- 「连续放量天数」= 从最新日往回数，成交额持续 > 近 20 日均值的连续天数；当天不满足记 0；
- 只覆盖国家队 20 只篮子，不是全市场 —— 出口文案必须写明。
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Callable, Mapping, Sequence

logger = logging.getLogger(__name__)

WINDOW = 250
MIN_SAMPLES = 120
VOLUME_MA = 20
SYNC_DAYS = 420
JOB_KIND = "etf_amount_daily"
JOB_LABEL = "ETF 每日成交额落库"

CALIBER = (
    "口径：ETF 日成交额来自东财日K(f57, 单位元→亿元)，按 (代码, 交易日) 落库；"
    "250 日分位 = 最新值在最近 250 个**已覆盖**交易日中的分位，样本不足 120 日不出数；"
    "连续放量天数 = 成交额持续高于近 20 日均值的连续交易日数。仅覆盖国家队 20 只宽基 ETF。"
)


def basket() -> list[tuple[str, str, str]]:
    """20 只篮子（代码, 名称, 跟踪指数）。与采集器同一份定义，不另写一份。"""
    from src.collectors.tq_etf_watch import ETF_BASKET

    return list(ETF_BASKET)


def secid_of(code: str) -> str:
    """ETF 代码 → 东财 secid（沪 `1.xxxxxx` / 深 `0.xxxxxx`）。

    `ETF_BASKET` 里的代码**带交易所后缀**（`510300.SH`），不能直接拼 secid
    （实测拼出 `1.510300.SH` → 东财直接断连、20 只全军覆没）。有后缀就以后缀为准，
    没有才回落到 `_cn_exchange()` 判市。
    """
    from marketdata.symbol import _cn_exchange

    raw = str(code).strip()
    head, _, suffix = raw.partition(".")
    suffix = suffix.upper()
    if suffix in ("SH", "SZ"):
        return f"{'1' if suffix == 'SH' else '0'}.{head}"
    ex = _cn_exchange(head)
    return f"{'1' if ex == 'sh' else '0'}.{head}"


def _upsert_sql() -> str:
    """按库方言取冲突子句（PG/SQLite 均支持 ON CONFLICT）。"""
    return (
        "INSERT INTO etf_daily_amount (etf_code, trade_date, amount_yi, close, source, updated_at) "
        "VALUES (:etf_code, :trade_date, :amount_yi, :close, :source, :updated_at) "
        "ON CONFLICT (etf_code, trade_date) DO UPDATE SET "
        "amount_yi = EXCLUDED.amount_yi, close = EXCLUDED.close, "
        "source = EXCLUDED.source, updated_at = EXCLUDED.updated_at"
    )


def sync(
    *,
    days: int = SYNC_DAYS,
    codes: Sequence[str] | None = None,
    fetcher: Callable[[str, int], list[Any]] | None = None,
    session_factory=None,
) -> dict:
    """拉取 ETF 日K（带成交额）→ upsert。返回统计，不抛。"""
    from sqlalchemy import text

    if fetcher is None:
        from marketdata.vendors.kline import fetch_eastmoney_kline as fetcher  # type: ignore[assignment]

    rows_total = 0
    ok = fail = 0
    details: list[dict] = []
    table = {c: (n, z) for c, n, z in basket()}
    targets = list(codes or table.keys())

    if session_factory is None:
        # B4.1: core 不许依赖 src.web。这里用**中立层** src.db.session（core 可直接用）。
        from src.db.session import SessionLocal as session_factory  # type: ignore[assignment]

    for code in targets:
        try:
            bars = fetcher(secid_of(code), int(days))
        except Exception as e:  # noqa: BLE001 - 单只失败不影响其余
            fail += 1
            details.append({"code": code, "error": f"{type(e).__name__}: {e}"[:120]})
            continue
        if not bars:
            fail += 1
            details.append({"code": code, "error": "上游无返回"})
            continue
        payload = []
        for b in bars:
            amount = getattr(b, "amount", None)
            payload.append(
                {
                    "etf_code": code,
                    "trade_date": str(getattr(b, "date", ""))[:10],
                    "amount_yi": (float(amount) / 1e8) if amount else None,  # 缺失保持 None
                    "close": float(getattr(b, "close", 0.0)) or None,
                    "source": "eastmoney",
                    "updated_at": datetime.now(),
                }
            )
        try:
            with session_factory() as sess:
                for row in payload:
                    sess.execute(text(_upsert_sql()), row)
                sess.commit()
            rows_total += len(payload)
            ok += 1
        except Exception as e:  # noqa: BLE001
            fail += 1
            details.append({"code": code, "error": f"落库失败: {type(e).__name__}: {e}"[:120]})
    return {
        "ok": ok > 0,
        "codes": len(targets),
        "succeeded": ok,
        "failed": fail,
        "rows": rows_total,
        "details": details,
        "reason": None if ok else "全部 ETF 取数/落库失败",
    }


def _percentile(values: Sequence[float], value: float) -> float | None:
    if not values:
        return None
    return 100.0 * sum(1 for v in values if v <= value) / len(values)


def per_etf_stats(*, days: int = WINDOW, session_factory=None) -> dict:
    """逐只 ETF：最新成交额 / 20 日均值 / 放量倍数 / 250 日分位 / 连续放量天数。"""
    from sqlalchemy import text

    if session_factory is None:
        # B4.1: core 不许依赖 src.web。这里用**中立层** src.db.session（core 可直接用）。
        from src.db.session import SessionLocal as session_factory  # type: ignore[assignment]

    items: list[dict[str, Any]] = []
    with session_factory() as sess:
        for code, name, target in basket():
            rows = sess.execute(
                text(
                    "SELECT trade_date, amount_yi FROM etf_daily_amount "
                    "WHERE etf_code = :c ORDER BY trade_date DESC LIMIT :n"
                ),
                {"c": code, "n": int(days) + VOLUME_MA},
            ).fetchall()
            seq = [(str(d)[:10], (float(a) if a is not None else None)) for d, a in reversed(rows)]
            vals = [(d, v) for d, v in seq if v is not None]
            item: dict[str, Any] = {
                "code": code,
                "name": name,
                "target": target,
                "as_of": vals[-1][0] if vals else None,
                "amount_yi": vals[-1][1] if vals else None,
                "ma20_yi": None,
                "ratio": None,
                "pct_250": None,
                "consecutive_up": 0,
                "samples": len(vals),
                "reason": None,
            }
            if len(vals) < VOLUME_MA + 1:
                item["reason"] = f"样本不足（需>{VOLUME_MA}个交易日，当前{len(vals)}）"
                items.append(item)
                continue
            last = vals[-1][1]
            ma20 = sum(v for _, v in vals[-(VOLUME_MA + 1) : -1]) / VOLUME_MA
            item["ma20_yi"] = round(ma20, 2)
            item["ratio"] = round(last / ma20, 2) if ma20 else None
            window_vals = [v for _, v in vals[-WINDOW:]]
            pct = _percentile(window_vals, last) if len(window_vals) >= MIN_SAMPLES else None
            item["pct_250"] = None if pct is None else round(pct, 1)
            if pct is None:
                item["reason"] = f"分位样本不足（需≥{MIN_SAMPLES}个交易日，当前{len(window_vals)}）"
            # 连续放量：从最新往回，逐日与「该日之前的 20 日均值」比，断了就停
            streak = 0
            for i in range(len(vals) - 1, VOLUME_MA - 1, -1):
                base = sum(v for _, v in vals[i - VOLUME_MA : i]) / VOLUME_MA
                if base and vals[i][1] > base:
                    streak += 1
                else:
                    break
            item["consecutive_up"] = streak
            items.append(item)

    dated = [i["as_of"] for i in items if i["as_of"]]
    return {
        "caliber": CALIBER,
        "window": WINDOW,
        "min_samples": MIN_SAMPLES,
        "as_of": max(dated) if dated else None,
        "count": len(items),
        "items": items,
    }


def run_job(*, days: int = SYNC_DAYS) -> dict:
    """cron 入口（交易日 15:40）：增量补齐 20 只 ETF 的每日成交额。"""
    from src.core.jobs import jobs
    from src.core.trade_phase import cn_now
    from src.core.trading_calendar import is_trading_day

    if not is_trading_day(cn_now().date()):
        return {"ok": True, "skipped": "non_trading_day", "rows": 0}
    job_id, is_new = jobs.create(JOB_KIND, JOB_LABEL)
    if not is_new:
        logger.warning("[etf-amount] 同类任务在跑，跳过本轮（job=%s）", job_id)
        return {"ok": True, "skipped": "in_flight", "job_id": job_id}
    try:
        jobs.start(job_id, "fetching")
        out = sync(days=days)
    except Exception as e:  # noqa: BLE001
        jobs.fail(job_id, str(e))
        logger.exception("ETF 成交额同步异常: %s", e)
        return {"ok": False, "error": str(e), "job_id": job_id}
    jobs.finish(job_id, out, context="ETF 成交额: ")
    return {**out, "job_id": job_id}
