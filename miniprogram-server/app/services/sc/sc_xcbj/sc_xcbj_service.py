"""
触客蓄水（sc_xcbj）业务逻辑层
包含 CRUD 操作 及 sc_wifi_data.task_status 同步
"""
from __future__ import annotations

import logging
from typing import Optional

from sqlalchemy import event, text, update as sql_update
from sqlalchemy.orm import Session

from app.models.sc.sc_xcbj import ScXcbj as ScXcbjModel
from app.models.sc.sc_wifi import ScWifiData
from app.schemas.sc.sc_xcbj import ScXcbjCreate, ScXcbjUpdate
from app.services.sc.sc_shared import clear_dash_wifi_cache

logger = logging.getLogger(__name__)

# ── 小程序提交 xcbj 后同步 wifi_data 的最终状态 ──
XCBJ_WIFI_FINAL_STATUS = "已完结"


# ── ORM 事件：xcbj 插入后同步 wifi_data ──
@event.listens_for(ScXcbjModel, "after_insert", propagate=False)
def _sync_wifi_on_xcbj_insert(mapper, connection, target):
    """新建 xcbj 记录时，若带有 wifi_data_id，立即将关联 WiFi 标记为已完成"""
    if not target.wifi_data_id:
        return
    connection.execute(
        sql_update(ScWifiData)
        .where(ScWifiData.id == target.wifi_data_id)
        .values(
            task_status=XCBJ_WIFI_FINAL_STATUS,
            updated_at=text("CURRENT_TIMESTAMP"),
        )
    )
    logger.info(
        "_sync_wifi_on_xcbj_insert: xcbj_id=%s wifi_data_id=%s → task_status=%s",
        target.id, target.wifi_data_id, XCBJ_WIFI_FINAL_STATUS,
    )


# ──────────────────────────────── CRUD ────────────────────────────────

def list_sc_xcbj(
    db: Session,
    page_num: int = 1,
    page_size: int = 20,
    keyword: Optional[str] = None,
) -> dict:
    """分页查询触客蓄水记录

    支持关键词搜索（客户姓名/电话号码）
    """
    page_num = max(page_num, 1)
    page_size = min(max(page_size, 1), 100)

    base_query = db.query(ScXcbjModel)

    # 关键词搜索：匹配客户姓名、电话号码
    if keyword and keyword.strip():
        like = f"%{keyword.strip()}%"
        from sqlalchemy import or_
        base_query = base_query.filter(
            or_(
                ScXcbjModel.customer_name.like(like),
                ScXcbjModel.phone_number.like(like),
                ScXcbjModel.site_address.like(like),
            )
        )

    total = base_query.count()
    rows = (
        base_query.order_by(ScXcbjModel.id.desc())
        .offset((page_num - 1) * page_size)
        .limit(page_size)
        .all()
    )

    return {
        "rows": rows,
        "total": total,
        "page_num": page_num,
        "page_size": page_size,
    }


def get_sc_xcbj(db: Session, row_id: int) -> Optional[ScXcbjModel]:
    """根据ID获取单条记录"""
    return db.query(ScXcbjModel).filter(ScXcbjModel.id == row_id).first()


def create_sc_xcbj(db: Session, data: ScXcbjCreate) -> ScXcbjModel:
    """创建触客蓄水记录

    若带有 wifi_data_id，数据库事务提交后自动清除 Dash 管理后台的
    WiFi 列表 Redis 缓存，确保前端立即看到最新的 task_status。
    """
    row = ScXcbjModel(**data.model_dump(exclude_unset=True))
    wifi_data_id = data.wifi_data_id  # 记录下，commit 后要用
    db.add(row)
    db.commit()
    db.refresh(row)
    # 若关联了 WiFi 数据点，清除 Dash 缓存
    if wifi_data_id:
        clear_dash_wifi_cache()
    return row


def update_sc_xcbj(db: Session, row_id: int, data: ScXcbjUpdate) -> Optional[ScXcbjModel]:
    """更新触客蓄水记录（部分字段更新）"""
    row = db.query(ScXcbjModel).filter(ScXcbjModel.id == row_id).first()
    if not row:
        return None
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    db.commit()
    db.refresh(row)
    return row


def delete_sc_xcbj(db: Session, row_id: int) -> bool:
    """删除触客蓄水记录"""
    row = db.query(ScXcbjModel).filter(ScXcbjModel.id == row_id).first()
    if not row:
        return False
    db.delete(row)
    db.commit()
    return True
