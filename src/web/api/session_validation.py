"""Per-account research observations under the decision ledger."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from src.core.permissions import PERM_VIEW_HEATMAP
from src.core.session_validation import CST, as_local, match_history, read_anchor, read_outcome
from src.core.trading_calendar import is_trading_day
from src.db.models import User
from src.web.api._authz import require_perm
from src.web.api.auth import get_current_user
from src.web.database import get_db, get_write_db

router = APIRouter(
    prefix="/research-observations",
    dependencies=[Depends(require_perm(PERM_VIEW_HEATMAP)), Depends(require_perm("view_quotes"))],
)
_RECORD_COLUMNS = """
    id, trade_date, board_type, block_code, name, snapshot_at, snapshot_pct, snapshot_amount,
    operator, threshold, symbol, note, created_at
"""


class ObservationInput(BaseModel):
    id: UUID
    board_type: Literal["industry", "concept"]
    block_code: str = Field(pattern=r"^[A-Za-z0-9_.-]{1,32}$")
    snapshot_at: datetime
    operator: Literal["gte", "lte"]
    threshold: float = Field(ge=-100, le=100, allow_inf_nan=False)
    symbol: str | None = Field(default=None, pattern=r"^[0-9]{6}$")
    note: str = Field(default="", max_length=400)


def _find(db: Session, user_id: str, observation_id: str) -> dict | None:
    row = db.execute(text(f"""
        SELECT {_RECORD_COLUMNS} FROM decision_research_observations WHERE user_id = :u AND id = :id
    """), {"u": user_id, "id": observation_id}).mappings().first()
    return dict(row) if row else None


@router.get("")
def list_observations(
    limit: int = Query(20, ge=1, le=50), offset: int = Query(0, ge=0),
    user: User = Depends(get_current_user), db: Session = Depends(get_db),
) -> dict:
    rows = db.execute(text(f"""
        SELECT {_RECORD_COLUMNS} FROM decision_research_observations WHERE user_id = :u
        ORDER BY created_at DESC, id DESC LIMIT :limit OFFSET :offset
    """), {"u": user.id, "limit": limit + 1, "offset": offset}).mappings().all()
    return {"items": [dict(row) for row in rows[:limit]], "has_more": len(rows) > limit}


@router.post("")
def create_observation(
    # 写入必须固定主库: 读路由会话的 SELECT 会钉在只读副本上, 随后的 INSERT 落到另一个连接,
    # 既读不到刚写的行, 也违背"读己之写"。
    body: ObservationInput, user: User = Depends(get_current_user), db: Session = Depends(get_write_db),
) -> dict:
    observation_id = str(body.id)
    existing = _find(db, user.id, observation_id)
    if existing:
        return existing
    if body.snapshot_at.utcoffset() is None:
        raise HTTPException(422, "快照时间需要时区")
    at = as_local(body.snapshot_at)
    if at > datetime.now(CST) or not is_trading_day(at.date()):
        raise HTTPException(422, "请选择已有的交易日快照")
    anchor = read_anchor(db, body.board_type, body.block_code, at)
    if anchor is None:
        raise HTTPException(404, "该时点的板块快照已不可用")
    params = {
        **anchor, "id": observation_id, "u": user.id, "trade_date": at.date().isoformat(),
        "board_type": body.board_type, "block_code": body.block_code, "operator": body.operator,
        "threshold": body.threshold, "symbol": body.symbol, "note": body.note.strip(),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    db.execute(text("""
        INSERT INTO decision_research_observations
            (id, user_id, trade_date, board_type, block_code, name, snapshot_at, snapshot_pct,
             snapshot_amount, operator, threshold, symbol, note, created_at)
        VALUES (:id, :u, :trade_date, :board_type, :block_code, :name, :snapshot_at, :snapshot_pct,
                :snapshot_amount, :operator, :threshold, :symbol, :note, :created_at)
        ON CONFLICT (id) DO NOTHING
    """), params)
    result = _find(db, user.id, observation_id)
    if result is None:
        raise HTTPException(409, "记录编号冲突，请重新打开建档表单")
    db.commit()
    return result


@router.get("/{observation_id}")
def get_observation(
    observation_id: UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db),
) -> dict:
    record = _find(db, user.id, str(observation_id))
    if record is None:
        raise HTTPException(404, "研究观察不存在")
    return {"record": record, "outcome": read_outcome(db, record)}


@router.get("/{observation_id}/history")
def historical_matches(
    observation_id: UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db),
) -> dict:
    record = _find(db, user.id, str(observation_id))
    if record is None:
        raise HTTPException(404, "研究观察不存在")
    return match_history(db, record)
