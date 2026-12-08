"""
隐患整治追踪（yw_yhzz）业务逻辑层
"""
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from ...models.yw.yw_yhzz import YwYhzz as YwYhzzModel


def _parse_datetime(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        try:
            return datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            pass
        try:
            if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
                return datetime.fromisoformat(raw + "T00:00:00")
        except ValueError:
            return value
    return value


def _normalize_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    normalized = dict(data)
    if normalized.get("is_resolved") is None and "is_resolved" in normalized:
        normalized["is_resolved"] = 0
    for field in ["resolution_time"]:
        if field in normalized:
            normalized[field] = _parse_datetime(normalized.get(field))
    return normalized


def list_yhzz(db: Session, skip: int = 0, limit: int = 100) -> List[YwYhzzModel]:
    return (
        db.query(YwYhzzModel)
        .order_by(YwYhzzModel.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )


def get_yhzz(db: Session, yhzz_id: int) -> Optional[YwYhzzModel]:
    return db.query(YwYhzzModel).filter(YwYhzzModel.id == yhzz_id).first()


def create_yhzz(db: Session, payload: Dict[str, Any]) -> YwYhzzModel:
    data = _normalize_payload(payload)
    row = YwYhzzModel(**data)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_yhzz(
    db: Session, yhzz_id: int, payload: Dict[str, Any]
) -> Optional[YwYhzzModel]:
    row = get_yhzz(db, yhzz_id)
    if row is None:
        return None
    data = _normalize_payload(payload)
    for key, value in data.items():
        setattr(row, key, value)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def delete_yhzz(db: Session, yhzz_id: int) -> bool:
    row = get_yhzz(db, yhzz_id)
    if row is None:
        return False
    db.delete(row)
    db.commit()
    return True
