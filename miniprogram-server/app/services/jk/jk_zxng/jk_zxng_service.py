from typing import Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.jk.jk_zxng import JkZxng
from app.schemas.jk.jk_zxng import JkZxngCreate, JkZxngQuery, JkZxngUpdate


def _clean(value: Optional[str]) -> Optional[str]:
    """清理字符串值，去除首尾空格"""
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def build_jk_zxng_filters(query: JkZxngQuery):
    """构建查询过滤条件"""
    conditions = []
    keyword = _clean(query.keyword)
    if keyword:
        # 关键词搜索：匹配区县、客户经理、集团名称、专线号码等多个字段
        like = f"%{keyword}%"
        conditions.append(
            or_(
                JkZxng.district.like(like),
                JkZxng.customer_manager.like(like),
                JkZxng.account_person_name.like(like),
                JkZxng.group_code.like(like),
                JkZxng.group_name.like(like),
                JkZxng.line_number.like(like),
                JkZxng.tariff_name.like(like),
            )
        )

    # 精确匹配字段
    exact_fields = {
        "district": JkZxng.district,
        "customer_manager": JkZxng.customer_manager,
        "group_code": JkZxng.group_code,
        "group_name": JkZxng.group_name,
        "line_type": JkZxng.line_type,
    }
    for field_name, column in exact_fields.items():
        value = _clean(getattr(query, field_name))
        if value:
            conditions.append(column.like(f"%{value}%"))

    # 开户人员联系方式精确匹配：前端传入当前登录用户手机号，DB 层直接过滤
    # 避免全库翻页后再前端过滤，大幅减少查询数据量
    contact = _clean(query.account_person_contact)
    if contact:
        conditions.append(JkZxng.account_person_contact == contact)

    # 数值字段精确匹配
    if query.line_open_year is not None:
        conditions.append(JkZxng.line_open_year == query.line_open_year)
    if query.line_open_month is not None:
        conditions.append(JkZxng.line_open_month == query.line_open_month)

    return conditions


def list_jk_zxng(db: Session, query: JkZxngQuery) -> dict:
    """查询专线能记录

    当 account_person_contact 有值时，前端只展示当前用户的少量数据（通常几十~几百条），
    跳过 offset/limit 一次性全量返回，避免分页循环多次请求导致加载过长。
    未传 account_person_contact 时保持原有分页逻辑不变。
    """
    page_num = max(int(query.page_num or 1), 1)
    page_size = min(max(int(query.page_size or 20), 1), 100)
    filters = build_jk_zxng_filters(query)

    base_query = db.query(JkZxng)
    if filters:
        base_query = base_query.filter(*filters)

    total = base_query.count()

    # 有手机号过滤时一次性全量返回，不再分页
    contact = _clean(query.account_person_contact)
    if contact:
        rows = base_query.order_by(JkZxng.id.desc()).all()
        return {
            "rows": rows,
            "total": total,
            "page_num": 1,
            "page_size": total,  # 表示全量返回
        }

    ordered_query = base_query.order_by(JkZxng.id.desc())
    rows = ordered_query.offset((page_num - 1) * page_size).limit(page_size).all()

    return {
        "rows": rows,
        "total": total,
        "page_num": page_num,
        "page_size": page_size,
    }


def get_jk_zxng(db: Session, row_id: int) -> Optional[JkZxng]:
    """根据ID获取单条记录"""
    return db.query(JkZxng).filter(JkZxng.id == row_id).first()


def create_jk_zxng(db: Session, data: JkZxngCreate) -> JkZxng:
    """创建专线能记录"""
    row = JkZxng(**data.model_dump(exclude_unset=True))
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_jk_zxng(db: Session, row_id: int, data: JkZxngUpdate) -> Optional[JkZxng]:
    """更新专线能记录"""
    row = db.query(JkZxng).filter(JkZxng.id == row_id).first()
    if not row:
        return None
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    db.commit()
    db.refresh(row)
    return row


def delete_jk_zxng(db: Session, row_id: int) -> bool:
    """删除专线能记录"""
    row = db.query(JkZxng).filter(JkZxng.id == row_id).first()
    if not row:
        return False
    db.delete(row)
    db.commit()
    return True
