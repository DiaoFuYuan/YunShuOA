import json
import random
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from app.core.database import SharedSessionLocal
from app.models.jk.jk_sjxs import JkSjxs as JkSjxsModel
from app.models.jk.jk_sjxs_operator import JkSjxsOperator as JkSjxsOperatorModel
from app.models.jk.jk_sjxs_business import JkSjxsBusiness as JkSjxsBusinessModel


_BUSINESS_TYPE_ALIASES = {
    "zhuanxian": "zhuanxian",
    "专线": "zhuanxian",
    "gongyouyun": "gongyouyun",
    "公有云": "gongyouyun",
    "wulianwang": "wulianwang",
    "物联网": "wulianwang",
    "idc": "idc",
    "IDC": "idc",
    "ftto": "ftto",
    "FTTO": "ftto",
    "qianliyan": "qianliyan",
    "千里眼": "qianliyan",
    "duancai": "duancai",
    "短彩": "duancai",
    "短彩类": "duancai",
    "其它": "其它",
    "其他": "其它",
    "other": "其它",
    "OTHER": "其它",
    "Other": "其它",
}


DEPT_FIELDS = ("dept_l1", "dept_l2", "dept_l3", "dept_l4")


def _generate_work_order_no(db: Session, created_at: Optional[datetime] = None) -> str:
    base_time = created_at or datetime.now()
    for second_offset in range(60):
        current_time = base_time + timedelta(seconds=second_offset)
        prefix = current_time.strftime("jk_sjgl_%Y%m%d%H%M%S")
        existing_rows = db.execute(
            text(
                """
                SELECT work_order_no
                FROM jk_sjxs
                WHERE work_order_no LIKE :prefix
                """
            ),
            {"prefix": f"{prefix}%"},
        ).all()
        existing = {
            str(row[0]).strip()
            for row in existing_rows
            if row and row[0]
        }
        # 随机打乱 00-99，优先用随机尾号
        seq_candidates = list(range(100))
        random.shuffle(seq_candidates)
        for seq in seq_candidates:
            candidate = f"{prefix}{seq:02d}"
            if candidate not in existing:
                return candidate
    raise ValueError("无法生成唯一工单号，请稍后重试")


def _normalize_business_type(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    normalized = value.strip()
    if not normalized:
        return normalized
    return _BUSINESS_TYPE_ALIASES.get(normalized, normalized)


def _normalize_operators_data(operators_data: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    normalized_ops: List[Dict[str, Any]] = []
    for op_data in operators_data or []:
        normalized_op = dict(op_data)
        normalized_biz_list: List[Dict[str, Any]] = []
        for biz_data in op_data.get("businesses", []) or []:
            normalized_biz = dict(biz_data)
            normalized_biz["business_type"] = _normalize_business_type(
                normalized_biz.get("business_type")
            )
            normalized_biz_list.append(normalized_biz)
        normalized_op["businesses"] = normalized_biz_list
        normalized_ops.append(normalized_op)
    return normalized_ops


def _build_dept_snapshot_by_user_id(db: Session, user_id: Optional[int]) -> Dict[str, Optional[str]]:
    empty_snapshot = {field: None for field in DEPT_FIELDS}
    if not user_id:
        return empty_snapshot

    with SharedSessionLocal() as shared_db:
        user_row = shared_db.execute(
            text(
                """
                SELECT dept_id
                FROM sys_user
                WHERE user_id = :user_id
                """
            ),
            {"user_id": int(user_id)},
        ).mappings().first()
        if not user_row or not user_row.get("dept_id"):
            return empty_snapshot

        dept_row = shared_db.execute(
            text(
                """
                SELECT dept_id, ancestors, dept_name
                FROM sys_dept
                WHERE dept_id = :dept_id
                """
            ),
            {"dept_id": int(user_row["dept_id"])},
        ).mappings().first()
        if not dept_row:
            return empty_snapshot

        ancestor_ids = [
            int(item)
            for item in str(dept_row.get("ancestors") or "").split(",")
            if item and item.strip() and item.strip() != "0"
        ]

        parts: List[str] = []
        if ancestor_ids:
            dept_name_stmt = text(
                """
                SELECT dept_id, dept_name
                FROM sys_dept
                WHERE dept_id IN :dept_ids
                """
            ).bindparams(bindparam("dept_ids", expanding=True))
            dept_rows = shared_db.execute(dept_name_stmt, {"dept_ids": ancestor_ids}).mappings().all()
            dept_name_map = {int(row["dept_id"]): row["dept_name"] for row in dept_rows if row.get("dept_name")}
            parts.extend(dept_name_map[dept_id] for dept_id in ancestor_ids if dept_id in dept_name_map)

        leaf_name = str(dept_row.get("dept_name") or "").strip()
        if leaf_name:
            parts.append(leaf_name)

        parts = parts[:4]
        return {
            "dept_l1": parts[0] if len(parts) > 0 else None,
            "dept_l2": parts[1] if len(parts) > 1 else None,
            "dept_l3": parts[2] if len(parts) > 2 else None,
            "dept_l4": parts[3] if len(parts) > 3 else None,
        }


def _build_submitter_snapshot_by_user_id(db: Session, user_id: Optional[int]) -> Dict[str, Optional[str]]:
    """根据用户ID获取提交人名称与电话冗余快照（删用户后仍保留）"""
    if not user_id:
        return {"submitter": None, "submitter_phone": None}
    with SharedSessionLocal() as shared_db:
        user_row = shared_db.execute(
            text(
                """
                SELECT real_name, nick_name, phonenumber
                FROM sys_user
                WHERE user_id = :user_id
                """
            ),
            {"user_id": int(user_id)},
        ).mappings().first()
    if not user_row:
        return {"submitter": None, "submitter_phone": None}
    # 用户名"用户"是系统默认值，不代表真实姓名，不应写入 submitter
    # 优先用 real_name > nick_name > 真实用户名（排除默认值"用户"）
    raw_name = user_row.get("real_name") or user_row.get("nick_name")
    submitter = raw_name if raw_name and raw_name != "用户" else None
    submitter_phone = user_row.get("phonenumber") or None
    return {"submitter": submitter, "submitter_phone": submitter_phone}


def _sync_operators(db: Session, row: JkSjxsModel, operators_data: List[Dict[str, Any]]) -> None:
    operators_data = _normalize_operators_data(operators_data)
    existing = {op.id: op for op in (row.operators or [])}
    incoming_ids = {op.get("id") for op in operators_data if op.get("id")}

    mapping = {}

    for op_data in operators_data:
        op_id = op_data.get("id")
        biz_list = op_data.get("businesses", [])

        if op_id and op_id in existing:
            op = existing[op_id]
            op.operator_type = op_data["operator_type"]
            op.operator_name = op_data.get("operator_name")

            existing_biz = {b.id: b for b in op.businesses}
            incoming_biz_ids = {b.get("id") for b in biz_list if b.get("id")}

            for biz_data in biz_list:
                biz_id = biz_data.get("id")
                if biz_id and biz_id in existing_biz:
                    biz = existing_biz[biz_id]
                    biz.business_type = biz_data["business_type"]
                    biz.path = biz_data.get("path")
                    biz.price = biz_data.get("price")
                    biz.expire = biz_data.get("expire")
                else:
                    new_biz = JkSjxsBusinessModel(
                        operator_id=op_id,
                        business_type=biz_data["business_type"],
                        path=biz_data.get("path"),
                        price=biz_data.get("price"),
                        expire=biz_data.get("expire"),
                    )
                    db.add(new_biz)

            for biz_id, biz in existing_biz.items():
                if biz_id not in incoming_biz_ids:
                    db.delete(biz)

            mapping[op.operator_type] = op.id
        else:
            new_op = JkSjxsOperatorModel(
                sjxs_id=row.id,
                operator_type=op_data["operator_type"],
                operator_name=op_data.get("operator_name"),
            )
            db.add(new_op)
            db.flush()

            for biz_data in biz_list:
                new_biz = JkSjxsBusinessModel(
                    operator_id=new_op.id,
                    business_type=biz_data["business_type"],
                    path=biz_data.get("path"),
                    price=biz_data.get("price"),
                    expire=biz_data.get("expire"),
                )
                db.add(new_biz)

            mapping[new_op.operator_type] = new_op.id

    for op_id, op in existing.items():
        if op_id not in incoming_ids:
            db.delete(op)

    db.flush()

    row.current_other_business = json.dumps(mapping, ensure_ascii=False)


def list_jk_sjxs(
    db: Session, user_id: int, skip: int = 0, limit: int = 100
) -> List[JkSjxsModel]:
    return (
        db.query(JkSjxsModel)
        .filter(JkSjxsModel.user_id == user_id)
        .order_by(JkSjxsModel.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )


def get_jk_sjxs(db: Session, user_id: int, row_id: int) -> Optional[JkSjxsModel]:
    return (
        db.query(JkSjxsModel)
        .filter(JkSjxsModel.user_id == user_id, JkSjxsModel.id == row_id)
        .first()
    )


def create_jk_sjxs(db: Session, user_id: int, payload: Dict[str, Any]) -> JkSjxsModel:
    operators_data = payload.pop("operators", [])
    # 工单号由后端统一生成，避免客户端复用历史值导致重复。
    payload.pop("work_order_no", None)

    payload.update(_build_dept_snapshot_by_user_id(db, user_id))
    # 写入提交人冗余字段，删用户后名称不丢失
    payload.update(_build_submitter_snapshot_by_user_id(db, user_id))

    row = JkSjxsModel(user_id=user_id, **payload)
    db.add(row)
    db.flush()
    row.work_order_no = _generate_work_order_no(db, row.create_time)
    db.flush()

    if operators_data:
        _sync_operators(db, row, operators_data)

    db.commit()
    db.refresh(row)
    return row


def update_jk_sjxs(
    db: Session, user_id: int, row_id: int, payload: Dict[str, Any]
) -> Optional[JkSjxsModel]:
    row = get_jk_sjxs(db, user_id, row_id)
    if row is None:
        return None

    operators_data = payload.pop("operators", None)
    payload.pop("work_order_no", None)

    should_refresh_dept = not any(getattr(row, field, None) for field in DEPT_FIELDS)
    if should_refresh_dept:
        payload.update(_build_dept_snapshot_by_user_id(db, row.user_id))

    for key, value in payload.items():
        setattr(row, key, value)

    if operators_data is not None:
        _sync_operators(db, row, operators_data)

    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def delete_jk_sjxs(db: Session, user_id: int, row_id: int) -> bool:
    row = get_jk_sjxs(db, user_id, row_id)
    if row is None:
        return False
    db.delete(row)
    db.commit()
    return True
