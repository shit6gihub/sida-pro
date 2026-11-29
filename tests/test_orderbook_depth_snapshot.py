"""Contract tests for the saved orderbook depth projection."""

import pytest
from fastapi import HTTPException

from src.core import hv_api_log, permissions, quote_snapshots
from src.web.api import orderbook


def test_depth_projects_real_levels_in_order(monkeypatch):
    snapshot = {
        "source": "thsdk",
        "latest_ts": "2026-11-27T10:00:05+08:00",
        "snapshot_age_sec": 61,
        "frames": [
            {"ts": 105, "ask_levels": [
                {"orderlevel": 1, "price": 12.34, "ordersque": [0]},
                {"orderlevel": 1, "price": 12.35, "ordersque": [14]},
                {"orderlevel": 2, "price": 12.35, "ordersque": []},
                {"orderlevel": 3, "price": 12.36, "ordersque": [-5]},
                {"orderlevel": 4, "price": 12.37, "ordersque": [1, None]},
                {"orderlevel": 11, "price": 12.38, "ordersque": [9]},
            ]},
            {"ts": 100, "bid_levels": [
                {"orderlevel": 1, "price": 12.32, "ordersque": [12, 7]},
            ]},
            {"ts": None},
        ],
    }
    monkeypatch.setattr(orderbook.orderbook_snapshot, "read_snapshot", lambda code: snapshot)
    monkeypatch.setattr(orderbook.orderbook_snapshot, "stale_threshold_sec", lambda: 60)
    result = orderbook.orderbook_depth_snapshot("000001")
    assert result["available"] and result["source"] == "thsdk"
    assert result["snapshot_age_sec"] == 61 and result["stale_after_sec"] == 60
    assert result["frames"] == [
        {"ts": 100, "levels": [{"side": "bid", "rank": 1, "price": 12.32, "hands": 19}]},
        {"ts": 105, "levels": [{"side": "ask", "rank": 1, "price": 12.34, "hands": 0}]},
    ]


def test_depth_window_and_empty_result(monkeypatch):
    sample = {"ask_levels": [{"orderlevel": 1, "price": 10, "ordersque": [1]}]}
    read: list[str] = []

    def snapshot(code):
        read.append(code)
        return {"frames": [{**sample, "ts": index} for index in range(1, 56)]}

    monkeypatch.setattr(orderbook.orderbook_snapshot, "read_snapshot", snapshot)
    data = orderbook.orderbook_depth_snapshot("USHA600000")
    assert len(data["frames"]) == 48 and data["frames"][0]["ts"] == 8
    assert orderbook.orderbook_depth_snapshot("not-a-symbol")["frames"] == []
    # USSH 是本模块旧风格前缀, 快照只按 to_ths_code 结果入库 → 必须折算成 USHA 才读得到
    assert orderbook.orderbook_depth_snapshot("USSH600000")["frames"]
    assert read == ["USHA600000", "USHA600000"]
    monkeypatch.setattr(orderbook.orderbook_snapshot, "read_snapshot", lambda code: None)
    assert not orderbook.orderbook_depth_snapshot("600000")["available"]


def test_depth_checks_l2_entitlement_before_reading(monkeypatch):
    def reject(user, permission, db):
        assert (user, permission, db) == ("viewer", permissions.PERM_VIEW_L2, "db")
        raise HTTPException(status_code=403)

    monkeypatch.setattr(permissions, "enforce_perm", reject)
    monkeypatch.setattr(hv_api_log, "log_high_value_call", lambda *args: pytest.fail("logged denied call"))
    monkeypatch.setattr(orderbook, "orderbook_depth_snapshot", lambda symbol: pytest.fail("read despite denial"))
    with pytest.raises(HTTPException) as error:
        orderbook.orderbook_depth("600000", "viewer", "db")
    assert error.value.status_code == 403


def test_depth_automatic_never_uses_trial(monkeypatch):
    monkeypatch.setattr(permissions, "has_perm", lambda *args: False)
    monkeypatch.setattr(permissions, "enforce_perm", lambda *args: pytest.fail("consumed a trial"))
    monkeypatch.setattr(orderbook, "orderbook_depth_snapshot", lambda symbol: pytest.fail("read despite denial"))
    with pytest.raises(HTTPException) as error:
        orderbook.orderbook_depth("600000", "member", "db", automatic=True)
    assert error.value.status_code == 403


@pytest.mark.parametrize("can_follow,automatic,market_open", [(False, False, True), (True, True, False), (True, True, True)])
def test_depth_reports_collector_state_even_without_frames(monkeypatch, can_follow, automatic, market_open):
    calls = []
    monkeypatch.setattr(permissions, "has_perm", lambda *args: can_follow)
    monkeypatch.setattr(permissions, "enforce_perm", lambda *args: None)
    monkeypatch.setattr(hv_api_log, "log_high_value_call", lambda *args: calls.append(args))
    monkeypatch.setattr(quote_snapshots, "in_trading_window", lambda: market_open)
    monkeypatch.setattr(orderbook.orderbook_snapshot, "snapshot_interval_sec", lambda: 20)
    monkeypatch.setattr(orderbook, "orderbook_depth_snapshot", lambda symbol: {"frames": [], "available": False})

    data = orderbook.orderbook_depth("600000", "user", "db", automatic=automatic)
    assert data == {
        "frames": [], "available": False, "live_updates_allowed": can_follow,
        "market_open": market_open, "refresh_interval_sec": 20,
    }
    assert calls == [("db", "user", "orderbook_depth", "600000")]
