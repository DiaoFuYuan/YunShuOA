from decimal import Decimal
from typing import Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.jk.jk_jkyw import JkJkyw
from app.schemas.jk.jk_jkyw import JkJkywQuery


def _clean(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def build_jk_jkyw_filters(query: JkJkywQuery):
    conditions = []
    keyword = _clean(query.keyword)
    if keyword:
        like = f"%{keyword}%"
        conditions.append(
            or_(
                JkJkyw.user_district.like(like),
                JkJkyw.user_phonenumber.like(like),
                JkJkyw.user_code.like(like),
                JkJkyw.user_name.like(like),
                JkJkyw.group_code.like(like),
                JkJkyw.group_name.like(like),
                JkJkyw.group_level.like(like),
            )
        )

    like_fields = {
        "user_district": JkJkyw.user_district,
        "user_phonenumber": JkJkyw.user_phonenumber,
        "user_code": JkJkyw.user_code,
        "user_name": JkJkyw.user_name,
        "group_code": JkJkyw.group_code,
        "group_name": JkJkyw.group_name,
        "group_level": JkJkyw.group_level,
    }
    for field_name, column in like_fields.items():
        value = _clean(getattr(query, field_name))
        if value:
            conditions.append(column.like(f"%{value}%"))

    return conditions


def list_jk_jkyw(db: Session, query: JkJkywQuery) -> dict:
    page_num = max(int(query.page_num or 1), 1)
    page_size = min(max(int(query.page_size or 20), 1), 100)
    all_data = bool(query.all_data)
    filters = build_jk_jkyw_filters(query)

    base_query = db.query(JkJkyw)
    if filters:
        base_query = base_query.filter(*filters)

    total = base_query.count()
    ordered_query = base_query.order_by(JkJkyw.id.asc())
    if all_data:
        rows = ordered_query.all()
        page_num = 1
        page_size = total
    else:
        rows = ordered_query.offset((page_num - 1) * page_size).limit(page_size).all()
    return {
        "rows": rows,
        "total": total,
        "page_num": page_num,
        "page_size": page_size,
    }


def get_jk_jkyw(db: Session, row_id: int) -> Optional[JkJkyw]:
    return db.query(JkJkyw).filter(JkJkyw.id == row_id).first()


def get_jk_jkyw_summary(db: Session, query: JkJkywQuery) -> list[dict]:
    filters = build_jk_jkyw_filters(query)
    q = db.query(
        JkJkyw.user_district.label("user_district"),
        func.count(JkJkyw.id).label("record_count"),
        func.coalesce(func.sum(JkJkyw.total), 0).label("total_amount"),
    )
    if filters:
        q = q.filter(*filters)
    rows = q.group_by(JkJkyw.user_district).order_by(JkJkyw.user_district.asc()).all()
    return [
        {
            "user_district": row.user_district or "未分配区县",
            "record_count": int(row.record_count or 0),
            "total_amount": row.total_amount or Decimal("0"),
        }
        for row in rows
    ]


def get_jk_jkyw_company_summary(db: Session, query: JkJkywQuery) -> list[dict]:
    filters = build_jk_jkyw_filters(query)
    q = db.query(
        JkJkyw.group_code.label("group_code"),
        JkJkyw.group_name.label("group_name"),
        JkJkyw.user_district.label("user_district"),
        func.count(JkJkyw.id).label("record_count"),
        func.coalesce(func.sum(JkJkyw.total), 0).label("total_amount"),
    )
    if filters:
        q = q.filter(*filters)
    rows = (
        q.group_by(JkJkyw.group_code, JkJkyw.group_name, JkJkyw.user_district)
        .order_by(JkJkyw.group_name.asc(), JkJkyw.user_district.asc(), JkJkyw.group_code.asc())
        .all()
    )
    return [
        {
            "group_code": row.group_code,
            "group_name": row.group_name,
            "user_district": row.user_district,
            "record_count": int(row.record_count or 0),
            "total_amount": row.total_amount or Decimal("0"),
        }
        for row in rows
    ]
