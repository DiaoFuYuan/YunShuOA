"""
取证收集（sc_qzsj）业务逻辑层

接口合同见《蓝军收集与取证收集-后端接口改造说明》第 5、7 节：
创建（宣传/办理/违规，含回执、幂等、附件绑定）、本人列表、本人详情、更新、软删除。
"""
from __future__ import annotations

import logging
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.sc.sc_qzsj import ScQzsj as ScQzsjModel
from app.models.user import User
from app.schemas.sc.sc_qzsj import ScQzsjCreate, ScQzsjUpdate
from app.services.sc.sc_collection import sc_collection_service as common

logger = logging.getLogger(__name__)

MODULE = common.MODULE_QZSJ

PROPAGANDA_FIELDS = ("category", "location", "feedback")
EVIDENCE_FIELDS = (
    "reported_from",
    "report_type",
    "appeal_number",
    "report_problem",
    "evidence_point",
    "related_clause",
)


def _active_query(db: Session):
    return db.query(ScQzsjModel).filter(ScQzsjModel.deleted_at.is_(None))


def _normalized_fields(data: dict, evidence_type: str) -> dict:
    """按 type 归一字段：与该类型无关的字段一律置空。"""
    if evidence_type == "propaganda":
        for field in EVIDENCE_FIELDS:
            data[field] = None
    else:
        for field in PROPAGANDA_FIELDS:
            data[field] = None
        if evidence_type == "violation":
            data["related_clause"] = None
    return data


def serialize_record(db: Session, record: ScQzsjModel) -> dict:
    attachments = common.build_attachment_list(db, MODULE, [record.id]).get(record.id, [])
    return {
        "id": record.id,
        "receipt_no": record.receipt_no,
        "type": record.type,
        "status": record.status,
        "collected_at": record.collected_at,
        "submitted_at": record.submitted_at,
        "category": record.category,
        "location": record.location,
        "feedback": record.feedback,
        "reported_from": record.reported_from,
        "report_type": record.report_type,
        "appeal_number": record.appeal_number,
        "report_problem": record.report_problem,
        "evidence_point": record.evidence_point,
        "related_clause": record.related_clause,
        "created_by": record.created_by,
        "created_by_name": record.created_by_name,
        "branch_name": record.branch_name,
        "reviewed_by_name": record.reviewed_by_name,
        "reviewed_at": record.reviewed_at,
        "review_remark": record.review_remark,
        "attachments": attachments,
    }


def list_own_records(
    db: Session,
    user: User,
    *,
    page: int = 1,
    page_size: int = 20,
    keyword: Optional[str] = None,
    status: Optional[str] = None,
    evidence_type: Optional[str] = None,
    start_at: Optional[str] = None,
    end_at: Optional[str] = None,
) -> dict:
    """本人列表：服务端按 Token 用户限定 created_by。"""
    common.ensure_app_permission(MODULE, user)

    page = max(int(page or 1), 1)
    page_size = min(max(int(page_size or 20), 1), 100)

    query = _active_query(db).filter(ScQzsjModel.created_by == user.id)

    if keyword and keyword.strip():
        like = f"%{keyword.strip()}%"
        query = query.filter(
            or_(
                ScQzsjModel.location.like(like),
                ScQzsjModel.report_problem.like(like),
                ScQzsjModel.evidence_point.like(like),
                ScQzsjModel.category.like(like),
                ScQzsjModel.report_type.like(like),
            )
        )

    if status:
        if status not in common.VALID_STATUSES:
            raise common._http_error(422, "status 只能为 submitted 或 reviewed", "INVALID_STATUS")
        query = query.filter(ScQzsjModel.status == status)

    if evidence_type:
        if evidence_type not in ("propaganda", "handling", "violation"):
            raise common._http_error(422, "type 不合法", "INVALID_TYPE")
        query = query.filter(ScQzsjModel.type == evidence_type)

    start_dt = common.parse_datetime_filter(start_at)
    end_dt = common.parse_datetime_filter(end_at, end_of_day=True)
    if start_dt:
        query = query.filter(ScQzsjModel.submitted_at >= start_dt)
    if end_dt:
        query = query.filter(ScQzsjModel.submitted_at <= end_dt)

    total = query.count()
    rows = (
        query.order_by(ScQzsjModel.submitted_at.desc(), ScQzsjModel.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    counts = common.attachment_counts(db, MODULE, [row.id for row in rows])

    items = [
        {
            "id": row.id,
            "receipt_no": row.receipt_no,
            "type": row.type,
            "collected_at": row.collected_at,
            "location": row.location,
            "reported_from": row.reported_from,
            "report_type": row.report_type,
            "status": row.status,
            "submitted_at": row.submitted_at,
            "branch_name": row.branch_name,
            "attachment_count": counts.get(row.id, 0),
        }
        for row in rows
    ]
    return {"total": total, "rows": items, "page": page, "page_size": page_size}


def get_own_record(db: Session, user: User, record_id: int) -> dict:
    common.ensure_app_permission(MODULE, user)
    record = (
        _active_query(db)
        .filter(ScQzsjModel.id == record_id, ScQzsjModel.created_by == user.id)
        .first()
    )
    if record is None:
        raise common._http_error(404, "记录不存在", "REPORT_NOT_FOUND")
    return serialize_record(db, record)


def create_record(
    db: Session,
    user: User,
    data: ScQzsjCreate,
    idempotency_key: Optional[str],
) -> tuple[dict, bool]:
    """创建取证收集记录，返回 (记录, 是否幂等重放)。"""
    common.ensure_app_permission(MODULE, user)

    idem_row, replayed = common.begin_idempotent_request(
        db, user, MODULE, idempotency_key, data.model_dump(mode="json")
    )
    if replayed:
        record = (
            _active_query(db)
            .filter(ScQzsjModel.id == idem_row.record_id)
            .first()
        )
        if record is None:
            raise common._http_error(409, "幂等请求对应的记录已删除", "REPORT_DELETED")
        return serialize_record(db, record), True

    try:
        files = common.load_and_validate_attachments(
            db, user, MODULE, data.attachments, evidence_type=data.type
        )
        now = common.now_cst()
        # 所属部门：按提交人手机号反查 4 级部门全路径，客户端不可指定
        branch_name = common.resolve_branch_name(getattr(user, "phone", None))

        fields = _normalized_fields(data.model_dump(), data.type)
        record, receipt_no = common.insert_record_with_receipt_no(
            db,
            MODULE,
            ScQzsjModel,
            {
                "type": data.type,
                "collected_at": fields["collected_at"],
                "category": fields["category"],
                "location": fields["location"],
                "feedback": fields["feedback"],
                "reported_from": fields["reported_from"],
                "report_type": fields["report_type"],
                "appeal_number": fields["appeal_number"],
                "report_problem": fields["report_problem"],
                "evidence_point": fields["evidence_point"],
                "related_clause": fields["related_clause"],
                "status": common.STATUS_SUBMITTED,
                "created_by": user.id,
                "created_by_name": common.display_name(user),
                "created_by_phone": getattr(user, "phone", None),
                "branch_name": branch_name,
                "submitted_at": now,
                "created_at": now,
                "updated_at": now,
            },
        )

        common.bind_attachments(db, MODULE, record.id, files)
        # 回填 attachment_paths，与管理端新增/编辑行为保持一致
        common.sync_record_attachment_paths(db, MODULE, record.id)

        if idem_row is not None:
            idem_row.record_id = record.id
            idem_row.receipt_no = receipt_no
            idem_row.status_code = 201
        db.commit()
        db.refresh(record)
        return serialize_record(db, record), False
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        raise common._http_error(
            422, "附件已被其他提交占用，请重新上传", "FILE_ALREADY_BOUND"
        ) from None
    except Exception as exc:
        db.rollback()
        logger.exception("create_sc_qzsj_failed user_id=%s: %s", user.id, exc)
        raise common._http_error(500, "创建失败，请稍后重试", "CREATE_FAILED") from exc


def update_own_record(
    db: Session,
    user: User,
    record_id: int,
    data: ScQzsjUpdate,
) -> dict:
    """更新本人取证收集记录；已审查记录不允许修改。"""
    common.ensure_app_permission(MODULE, user)

    record = (
        _active_query(db)
        .filter(ScQzsjModel.id == record_id)
        .with_for_update()
        .first()
    )
    if record is None or record.created_by != user.id:
        raise common._http_error(404, "记录不存在", "REPORT_NOT_FOUND")
    if record.status == common.STATUS_REVIEWED:
        raise common._http_error(409, "记录已审查，不能修改", "REPORT_LOCKED")

    updates = data.model_dump(exclude_unset=True, exclude_none=True)
    if record.type == "propaganda":
        updates = {
            key: value
            for key, value in updates.items()
            if key in PROPAGANDA_FIELDS or key == "collected_at"
        }
    else:
        updates = {
            key: value
            for key, value in updates.items()
            if key in EVIDENCE_FIELDS or key == "collected_at"
        }
        if record.type == "violation":
            updates.pop("related_clause", None)

    for field, value in updates.items():
        setattr(record, field, value)
    record.updated_at = common.now_cst()

    db.commit()
    db.refresh(record)
    return serialize_record(db, record)


def delete_own_record(db: Session, user: User, record_id: int) -> dict:
    """本人物理删除记录；已审查记录需走管理端流程。"""
    common.ensure_app_permission(MODULE, user)

    record = (
        _active_query(db)
        .filter(ScQzsjModel.id == record_id)
        .with_for_update()
        .first()
    )
    if record is None or record.created_by != user.id:
        raise common._http_error(404, "记录不存在", "REPORT_NOT_FOUND")
    if record.status == common.STATUS_REVIEWED:
        raise common._http_error(409, "记录已审查，不能删除", "REPORT_LOCKED")

    record_pk = record.id
    # 回收：附件在同一事务内置 deleted 并解绑，commit 后再删物理文件
    file_paths = common.detach_record_files(db, MODULE, [record_pk])
    db.delete(record)
    db.commit()
    common.purge_record_files(file_paths)
    return {"id": record_pk, "deleted": True}
