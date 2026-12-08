"""
宽带信息登记（sc_ckxs）业务逻辑层
包含 CRUD 操作和文件上传处理
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime
from typing import Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy import event, text, update as sql_update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import get_history

from app.common.image_converter import normalize_image_bytes
from app.models.sc.sc_ckxs import ScCkxs as ScCkxsModel
from app.models.sc.sc_wifi import ScWifiData
from app.schemas.sc.sc_ckxs import ScCkxsCreate, ScCkxsUpdate
from app.services.sc import sc_file_cleanup
from app.services.sc.sc_shared import clear_dash_wifi_cache

logger = logging.getLogger(__name__)

# ── 文件存储目录（宿主机路径） ──
# APP图片路径：仅支持图片，最大 5MB
APP_IMGS_DIR = "/opt/yunshuoa/xcx_data/sc/ckxs/app_imgs"
# 问查算比单路径：支持图片和各类文档
WCSB_IMGS_DIR = "/opt/yunshuoa/xcx_data/sc/ckxs/wcsb_imgs"

# ── 对外访问的 URL 前缀（走鉴权 API 端点，不直接暴露静态目录） ──
APP_IMGS_URL_PREFIX = "/sc_ckxs/files/app_imgs"
WCSB_IMGS_URL_PREFIX = "/sc_ckxs/files/wcsb_imgs"

# ── APP 图片上传最大大小（5MB） ──
MAX_APP_IMG_SIZE_BYTES = 5 * 1024 * 1024

# ── CKXS 工单状态 → WiFi 任务状态映射 ──
CKXS_TO_WIFI_TASK_STATUS = {
    "待处理": "任务进行中",
    "待管理员审批": "任务进行中",
    "已拒绝": "任务进行中",
    "已蓄水": "已蓄水",
}


def _upgrade_progress_on_approval(executor, wifi_data_id: int) -> None:
    """工单审核通过（已蓄水）时，把任务进度中该点位已有的「已蓄水（审核中）」升级为「已蓄水（审核通过）」。

    只升级不追加：小程序提交时写入的是「已蓄水（审核中）」，审核通过后同一条
    变为「已蓄水（审核通过）」，避免产生两条重复记录。
    executor 为 SQLAlchemy Connection 或 Session（两者均有 .execute）。
    """
    tasks = executor.execute(
        text(
            "SELECT id, task_progress_detail FROM sc_wifi_tasklist "
            "WHERE JSON_CONTAINS(point_coords, JSON_OBJECT('id', :wifi_data_id))"
        ),
        {"wifi_data_id": wifi_data_id},
    ).fetchall()
    point_key = str(wifi_data_id)
    for task_id, detail in tasks:
        if not detail:
            continue
        try:
            progress = json.loads(detail)
        except (json.JSONDecodeError, TypeError):
            continue
        point_progress = progress.get(point_key)
        if not isinstance(point_progress, dict):
            continue
        changed = False
        for k, v in list(point_progress.items()):
            if v == "已蓄水（审核中）":
                point_progress[k] = "已蓄水（审核通过）"
                changed = True
        if changed:
            executor.execute(
                text(
                    "UPDATE sc_wifi_tasklist SET task_progress_detail = :detail "
                    "WHERE id = :task_id"
                ),
                {
                    "detail": json.dumps(progress, ensure_ascii=False),
                    "task_id": task_id,
                },
            )
            logger.info(
                "_upgrade_progress_on_approval: wifi_data_id=%s task_id=%s 已蓄水（审核中）→已蓄水（审核通过）",
                wifi_data_id, task_id,
            )


def _sync_wifi_task_status_via_connection(connection, target: ScCkxsModel) -> None:
    """通过 flush 期间的 connection 直接执行 UPDATE，避免 session.query() 导致
    MySQL "Command Out of Sync" (2014) 错误。

    在 ORM 事件（before_update / after_insert）中调用 session.query() 会触发
    额外的 SELECT 查询，而此时连接正在处理 flush 的 INSERT/UPDATE 游标，
    导致 PyMySQL 抛出 2014 异常，使整个事务回滚（包括 work_order_status 的变更）。
    """
    if not target.wifi_data_id:
        return

    mapped_status = CKXS_TO_WIFI_TASK_STATUS.get(
        target.work_order_status,
        "任务进行中",
    )
    connection.execute(
        sql_update(ScWifiData)
        .where(ScWifiData.id == target.wifi_data_id)
        .values(
            task_status=mapped_status,
            updated_at=text("CURRENT_TIMESTAMP"),
        )
    )
    # 工单审核通过（已蓄水）时，同事务升级任务进度：审核中 → 审核通过
    if mapped_status == "已蓄水":
        _upgrade_progress_on_approval(connection, target.wifi_data_id)
    logger.info(
        "_sync_wifi_task_status_via_connection: ckxs_id=%s wifi_data_id=%s work_order_status=%s → task_status=%s",
        target.id, target.wifi_data_id, target.work_order_status, mapped_status,
    )


@event.listens_for(ScCkxsModel, "after_insert", propagate=False)
def _sync_wifi_task_status_on_insert(mapper, connection, target):
    """新建 CKXS 记录时，若带有 wifi_data_id，立即同步关联 WiFi 任务状态。"""
    _sync_wifi_task_status_via_connection(connection, target)


@event.listens_for(ScCkxsModel, "before_update", propagate=False)
def _sync_wifi_task_status_on_update(mapper, connection, target):
    """任何 CKXS work_order_status 变更都同步关联 WiFi 任务状态。

    使用 connection.execute() 直接更新 sc_wifi_data.task_status，
    避免在 flush 期间执行 session.query() 导致 "Command Out of Sync" 错误。
    """
    history = get_history(target, "work_order_status")
    if not history.has_changes():
        return
    _sync_wifi_task_status_via_connection(connection, target)


# ── 允许的 MIME 类型 ──
# APP图片：仅允许图片格式（JPEG/PNG/GIF/WebP/BMP/HEIC）
# HEIC/HEIF 会被 normalize_image_bytes 在上传时转码为 JPEG
ALLOWED_APP_IMGS_TYPES = frozenset({
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/heic",
    "image/heif",
})
# 问查算比单允许的扩展名（图片 + 文档）
# WHY: 微信小程序 wx.uploadFile 上传时 content_type 常为 application/octet-stream，
#      无法依赖 MIME 区分图片与文档，因此校验以文件扩展名为准。
ALLOWED_WCSB_IMAGE_EXTS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"})
ALLOWED_WCSB_DOC_EXTS = frozenset({
    ".pdf", ".doc", ".docx", ".xls", ".xlsx",
    ".ppt", ".pptx", ".txt", ".csv", ".odt", ".ods",
})
ALLOWED_WCSB_EXTS = ALLOWED_WCSB_IMAGE_EXTS | ALLOWED_WCSB_DOC_EXTS

# 问查算比单上传最大大小（20MB）
MAX_WCSB_SIZE_BYTES = 20 * 1024 * 1024

WCSB_FORMAT_ERROR_MSG = (
    "问查算比单仅支持图片(jpg/jpeg/png/webp)和文档(pdf/doc/docx/xls/xlsx/ppt/pptx/txt/csv/odt/ods)格式"
)

# ── 文件扩展名映射（用于无法从 content_type 推断时回退到文件扩展名） ──
_CONTENT_TYPE_TO_EXT: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/heic": ".heic",
    "image/heif": ".heif",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/tiff": ".tiff",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-msvideo": ".avi",
    "video/x-matroska": ".mkv",
    "video/webm": ".webm",
    "video/x-ms-wmv": ".wmv",
    "video/x-flv": ".flv",
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "text/plain": ".txt",
    "text/csv": ".csv",
    "application/vnd.oasis.opendocument.text": ".odt",
    "application/vnd.oasis.opendocument.spreadsheet": ".ods",
}


def ensure_storage_dirs() -> None:
    """确保文件存储目录存在"""
    os.makedirs(APP_IMGS_DIR, exist_ok=True)
    os.makedirs(WCSB_IMGS_DIR, exist_ok=True)


def _get_ext(client_ext: str, content_type: str) -> str:
    """根据文件扩展名和 content_type 确定最终扩展名"""
    ext = client_ext
    if not ext or ext == ".":
        # 回退到 content_type 映射
        ext = _CONTENT_TYPE_TO_EXT.get(content_type.lower(), "")
    return ext.lower()


def _save_file(file: UploadFile, target_dir: str, filename: str) -> None:
    """将上传文件写入目标目录"""
    file_path = os.path.join(target_dir, filename)
    with open(file_path, "wb") as target:
        target.write(file.file.read())


# ──────────────────────────────── WiFi字段自动回填 ────────────────────────────────

def _populate_wifi_fields(db: Session, payload: dict) -> None:
    """如果 payload 中提供了 wifi_data_id，从 sc_wifi_data 查询并自动回填
    wifi_operator / longitude / latitude / grid_id / micro_grid_id / village_id 六个字段。

    使用 setdefault：仅当字段未显式传入时才自动填充，
    允许前端在未来手动覆盖自动值（兼容手动修正场景）。
    """
    wifi_data_id = payload.get("wifi_data_id")
    if not wifi_data_id:
        return
    wifi = db.query(ScWifiData).filter(ScWifiData.id == wifi_data_id).first()
    if not wifi:
        logger.warning("_populate_wifi_fields: sc_wifi_data id=%s not found", wifi_data_id)
        return
    payload.setdefault("wifi_operator", wifi.wifi_operator)
    payload.setdefault("longitude", wifi.longitude)
    payload.setdefault("latitude", wifi.latitude)
    payload.setdefault("grid_id", wifi.grid_id)
    payload.setdefault("micro_grid_id", wifi.micro_grid_id)
    payload.setdefault("village_id", wifi.village_id)


# ──────────────────────────────── CRUD ────────────────────────────────

def list_sc_ckxs(
    db: Session,
    page_num: int = 1,
    page_size: int = 20,
    keyword: Optional[str] = None,
    submitter_phone: Optional[str] = None,
    work_order_status: Optional[str] = None,
) -> dict:
    """分页查询宽带信息登记记录

    支持关键词搜索（工单号/关键人姓名/关键人手机号）和精确过滤
    """
    page_num = max(page_num, 1)
    page_size = min(max(page_size, 1), 100)

    base_query = db.query(ScCkxsModel)

    # 关键词搜索：匹配工单号、关键人姓名、关键人手机号
    if keyword and keyword.strip():
        like = f"%{keyword.strip()}%"
        from sqlalchemy import or_
        base_query = base_query.filter(
            or_(
                ScCkxsModel.work_order_no.like(like),
                ScCkxsModel.contact_name.like(like),
                ScCkxsModel.contact_phone.like(like),
            )
        )

    # 提交人手机号精确过滤
    if submitter_phone and submitter_phone.strip():
        base_query = base_query.filter(
            ScCkxsModel.submitter_phone == submitter_phone.strip()
        )

    # 工单状态精确过滤
    if work_order_status and work_order_status.strip():
        base_query = base_query.filter(
            ScCkxsModel.work_order_status == work_order_status.strip()
        )

    total = base_query.count()
    rows = (
        base_query.order_by(ScCkxsModel.id.desc())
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


def get_sc_ckxs(db: Session, row_id: int) -> Optional[ScCkxsModel]:
    """根据ID获取单条记录"""
    return db.query(ScCkxsModel).filter(ScCkxsModel.id == row_id).first()


def check_image_hash_duplicate(
    db: Session,
    hashes: dict[str, str] | str | None,
    exclude_row_id: int | None = None,
) -> dict | None:
    """比对图片指纹是否已被使用过（**多字段**双层比对）。

    比对范围（全量，任一字段命中即算重复）：
      · sc_ckxs.app_imgs_hash              其他工单的现场照片
      · sc_ckxs.inquiry_comparison_hash    其他工单的问查算比单
      · sc_ckxs_ocrcheck(type=3)           持久清单（含已被删除的工单）
    存在一个命中 → 返回来源信息；全部未命中 → None。

    Args:
        hashes: 待比对的指纹集合 {指纹字段名: 指纹}；
                也兼容直接传单个指纹字符串（内部转为 app_imgs_hash）。

    WHY 双层 (2026-09-23):
      · sc_ckxs.*_hash           随工单存在，用户重新提交删单时一并消失
      · sc_ckxs_ocrcheck(type=3) 永久清单，删单后依然保留
      只查前者会在「删单后重传同一张图」时漏判，故两层取并集。

    Returns:
        {"field", "hash", "source", "work_order_no", "created_at", "row_id"} 或 None
    """
    if isinstance(hashes, str):
        hashes = {"app_imgs_hash": hashes}
    if not hashes:
        return None
    valid = {f: h for f, h in hashes.items() if h and h.isascii()}
    if not valid:
        return None
    values = list(valid.values())

    # ── 层 1：其他工单正在使用的同一张图（**同字段之间**比对）──
    # 逐字段独立查询，避免「A 的现场照片」命中「B 的问查算比单」这类跨字段误判。
    for path_field, hash_field, _ in DEDUP_IMAGE_FIELDS:
        one_hash = valid.get(hash_field)
        if not one_hash:
            continue
        column = getattr(ScCkxsModel, hash_field, None)
        if column is None:
            continue
        query = db.query(ScCkxsModel).filter(column == one_hash)
        if exclude_row_id is not None:
            query = query.filter(ScCkxsModel.id != exclude_row_id)
        row = query.order_by(ScCkxsModel.id.asc()).first()
        if row is not None:
            return {
                "field": hash_field,
                "hash": one_hash,
                "source": "work_order",
                "work_order_no": row.work_order_no,
                "created_at": row.create_time,
                "row_id": row.id,
            }

    # ── 层 2：持久指纹清单（含已被删除的工单）──
    from app.services.sc.sc_ckxs_ocr.sc_ckxs_ocr_service import check_image_duplicate

    for hash_field, image_hash in valid.items():
        persisted = check_image_duplicate(db, image_hash)
        if persisted:
            return {
                "field": hash_field,
                "hash": image_hash,
                "source": "persistent",
                "work_order_no": persisted.get("source_work_order_no"),
                "created_at": persisted.get("created_at"),
                "row_id": None,
            }
    return None


def _describe_dup_source(dup: dict) -> str:
    """把命中的来源信息格式化成可读描述（用于 return_reason 与接口错误提示）"""
    src_no = dup.get("work_order_no")
    src_time = dup.get("created_at")
    if src_no:
        desc = f"（来源工单：{src_no}"
        if src_time:
            desc += f"，时间：{src_time:%Y-%m-%d %H:%M}"
        return desc + "）"
    if dup.get("source") == "persistent":
        return "（历史提交记录，来源工单未记录）"
    return ""


def build_image_dup_message(dup: dict) -> str:
    """图片重复时面向提交人的统一文案"""
    return (
        f"该账单图片已提交过{_describe_dup_source(dup)}，"
        "请勿重复提交同一张图片；请上传新的账单截图后重新提交。"
    )


def create_sc_ckxs(db: Session, data: ScCkxsCreate) -> ScCkxsModel:
    """创建宽带信息登记记录（并记录现场照片指纹）"""
    payload = data.model_dump(exclude_unset=True)
    # 根据 wifi_data_id 自动回填 WiFi 冗余字段
    _populate_wifi_fields(db, payload)

    # 记录【所有图片字段】的指纹：供后续提交时全量比对（毫秒级，不涉及 OCR）
    payload.update(_compute_image_hashes(payload))

    row = ScCkxsModel(**payload)
    db.add(row)
    _sync_wifi_task_status(db, row)
    db.commit()
    db.refresh(row)
    # 若关联了 WiFi 数据点，清除 Dash 缓存
    if row.wifi_data_id:
        clear_dash_wifi_cache()
    return row


def check_image_dup_before_create(
    db: Session,
    app_imgs_path: str | None,
    inquiry_comparison_path: str | None = None,
) -> list[str] | None:
    """提交前图片查重（**纯哈希比对，不跑 OCR**）。

    比对工单的**全部图片字段**：现场照片 + 问查算比单。
    存在一个命中 → 返回错误消息列表；全部未命中／无图／文件缺失 → 返回 None。

    WHY 替换原 check_ocr_dedup_before_create (2026-09-23):
      原实现会在提交接口里调用 _get_ocr() 跑一次完整 OCR（约 13 秒），
      提交接口无法接受这种延迟；且它只查号码，而账单页对号码打码导致永不命中。
      改为比对图片指纹（毫秒级），与审核阶段的查重口径一致。
    """
    payload = {
        "app_imgs_path": app_imgs_path,
        "inquiry_comparison_path": inquiry_comparison_path,
    }
    hashes = _compute_image_hashes(payload)
    if not hashes:
        return None

    dup = check_image_hash_duplicate(db, hashes)
    if not dup:
        return None

    logger.info(
        "提交前图片查重命中: field=%s, hash=%s, 来源=%s, 来源工单=%s",
        dup.get("field"), (dup.get("hash") or "")[:16],
        dup.get("source"), dup.get("work_order_no") or "未知",
    )
    return [build_image_dup_message(dup)]



def update_sc_ckxs(db: Session, row_id: int, data: ScCkxsUpdate) -> Optional[ScCkxsModel]:
    """更新宽带信息登记记录（部分字段更新）"""
    row = db.query(ScCkxsModel).filter(ScCkxsModel.id == row_id).first()
    if not row:
        return None
    update_dict = data.model_dump(exclude_unset=True)
    # 若提供了 wifi_data_id，自动回填 WiFi 冗余字段
    if "wifi_data_id" in update_dict:
        _populate_wifi_fields(db, update_dict)

    # 人工把状态改为成功态时，清空自动审核留下的退回原因。
    # WHY (2026-09-24): 自动审核判「已拒绝」会写入 return_reason（含「未通过」等
    #   文案）。管理员核实后手工改为「已蓄水」时，该原因即成为过期信息，会让小程序
    #   与管理台仍显示「未通过」，与实际状态矛盾。与管理台口径保持一致。
    if update_dict.get("work_order_status") in AUDIT_SUCCESS_STATUSES:
        update_dict["return_reason"] = None

    for key, value in update_dict.items():
        setattr(row, key, value)
    if "work_order_status" in update_dict:
        _sync_wifi_task_status(db, row)
    db.commit()
    db.refresh(row)
    # 若关联了 WiFi 数据点且修改了工单状态，清除 Dash 缓存
    if row.wifi_data_id and "work_order_status" in update_dict:
        clear_dash_wifi_cache()
    return row


def delete_sc_ckxs(db: Session, row_id: int) -> bool:
    """删除宽带信息登记记录，同时登记关联附件清理（事务提交后物理删除，防止文件堆积）"""
    row = db.query(ScCkxsModel).filter(ScCkxsModel.id == row_id).first()
    if not row:
        return False

    # 同一事务内登记待清理附件：提交成功才允许物理删除，
    # 避免事务回滚后出现"工单还在、文件已丢"
    cleanup_rows = sc_file_cleanup.enqueue_cleanup_rows(
        db,
        biz_type="ckxs",
        work_order_id=row.id,
        work_order_no=row.work_order_no,
        wifi_data_id=row.wifi_data_id,
        files=[
            (APP_IMGS_DIR, row.app_imgs_path),
            (WCSB_IMGS_DIR, row.inquiry_comparison_path),
        ],
    )

    db.delete(row)
    db.commit()

    # 事务提交后立即清理物理文件；失败文件留在队列，由后台补偿循环重试
    sc_file_cleanup.try_process_rows(db, cleanup_rows)
    return True


def resubmit_sc_ckxs(db: Session, row_id: int, current_user_phone: str) -> dict:
    """重新提交被拒绝的宽带信息登记工单（小程序端"重新提交"）

    在同一数据库事务中完成：
    1. 锁定并校验工单：状态必须是"已拒绝/已驳回/重复拒绝"，
       且只能操作本人提交的工单
    2. 登记待清理附件（与删除同一事务，提交成功才允许物理删除）
    3. 还原关联 WiFi 点位：task_status → 任务进行中、清空 finished_at，
       使点位立即重新出现在待办工单中
    4. 删除该拒绝工单

    NOTE (2026-09-23): 「重复拒绝」也允许重提。它在语义上属于"请重新上传"，
    若不开放重提，工单会永久残留（实例：id=985 自 2026-09-17 卡住）。
    重提后记录被删除，但图片哈希仍留在 sc_ckxs_ocrcheck 中 —— 若用户再次
    上传同一张图，仍会被图片查重拦下。

    事务提交后立即清理物理文件（失败自动进入重试队列），
    并清除 Dash WiFi 列表缓存（不阻塞主流程）。
    """
    row = (
        db.query(ScCkxsModel)
        .filter(ScCkxsModel.id == row_id)
        .with_for_update()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    if row.work_order_status not in ("已拒绝", "已驳回", "重复拒绝"):
        raise HTTPException(status_code=400, detail="该工单不是退回状态")
    if row.submitter_phone and row.submitter_phone != (current_user_phone or ""):
        raise HTTPException(status_code=403, detail="无权操作该工单")

    # 提交前取出需要回读的字段（commit 后 ORM 对象失效，无法再访问属性）
    wifi_data_id = row.wifi_data_id
    deleted_record_id = row.id
    work_order_no = row.work_order_no
    app_imgs_path = row.app_imgs_path
    inquiry_comparison_path = row.inquiry_comparison_path

    # 同一事务内登记待清理附件（事务回滚时登记一并回滚，文件不会被误删）
    cleanup_rows = sc_file_cleanup.enqueue_cleanup_rows(
        db,
        biz_type="ckxs",
        work_order_id=row.id,
        work_order_no=work_order_no,
        wifi_data_id=wifi_data_id,
        files=[
            (APP_IMGS_DIR, app_imgs_path),
            (WCSB_IMGS_DIR, inquiry_comparison_path),
        ],
    )

    # 还原关联 WiFi 点位（统一恢复为"任务进行中"，清空完成时间）
    if wifi_data_id:
        db.execute(
            sql_update(ScWifiData)
            .where(ScWifiData.id == wifi_data_id)
            .values(
                task_status="任务进行中",
                finished_at=None,
            )
        )

    db.delete(row)
    db.commit()

    logger.info(
        "sc_ckxs_resubmit biz_type=ckxs work_order_id=%s work_order_no=%s wifi_data_id=%s "
        "db_delete_result=deleted wifi_restore_result=%s attachments=%r",
        deleted_record_id,
        work_order_no,
        wifi_data_id,
        "restored" if wifi_data_id else "skipped_no_wifi_data_id",
        [app_imgs_path, inquiry_comparison_path],
    )

    # 事务提交后清理关联物理文件；失败文件留在队列，由后台补偿循环重试
    done, failed = sc_file_cleanup.try_process_rows(db, cleanup_rows)
    if failed:
        logger.warning(
            "sc_ckxs_resubmit cleanup_result=partial_failed work_order_id=%s done=%s failed=%s "
            "（失败文件已进入重试队列，等待后台补偿）",
            deleted_record_id,
            done,
            failed,
        )

    # 清除 Dash WiFi 列表缓存，确保点位立即重新出现在待办工单
    if wifi_data_id:
        clear_dash_wifi_cache()

    return {
        "wifi_data_id": wifi_data_id,
        "task_status": "任务进行中",
        "deleted_record_id": deleted_record_id,
    }


# ──────────────────────────────── 文件上传 ────────────────────────────────

async def upload_app_imgs(file: UploadFile) -> str:
    """上传 APP 图片 - 仅允许图片格式，最大 5MB"""
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="缺少文件")

    content_type = (file.content_type or "").lower()
    # 校验：仅允许图片类型
    if content_type not in ALLOWED_APP_IMGS_TYPES:
        raise HTTPException(status_code=400, detail="APP图片仅支持图片格式（jpg/png/gif/webp/bmp）")

    ensure_storage_dirs()
    ext = _get_ext(os.path.splitext(file.filename)[1], content_type)
    if not ext:
        raise HTTPException(status_code=400, detail="不支持的图片类型")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="图片文件为空")

    # HEIC/HEIF → JPEG：iPhone 默认 HEIC，OpenCV 与浏览器均无法解码。
    # 不转码会导致 OCR 审核永久报 "Image read Error"（连续失败后转人工），
    # 且管理台/小程序无法预览附件。
    data, converted_ext = normalize_image_bytes(data, max_bytes=MAX_APP_IMG_SIZE_BYTES)
    if converted_ext:
        ext = converted_ext

    # 校验：文件大小不超过 5MB（按转码后大小判定，HEIC→JPEG 体积可能有变化）
    if len(data) > MAX_APP_IMG_SIZE_BYTES:
        raise HTTPException(status_code=400, detail=f"图片文件不能超过 5MB，当前大小为 {len(data) / (1024*1024):.1f}MB")

    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(APP_IMGS_DIR, filename)
    with open(file_path, "wb") as target:
        target.write(data)

    return f"{APP_IMGS_URL_PREFIX}/{filename}"


async def upload_inquiry_comparison(file: UploadFile) -> str:
    """上传问查算比单 - 支持图片(jpg/jpeg/png/webp)和文档(pdf/doc/docx/xls/xlsx 等)，最大 20MB"""
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="缺少文件")

    content_type = (file.content_type or "").lower()
    # 微信小程序 wx.uploadFile 上传时 content_type 常为 application/octet-stream，
    # 因此以文件扩展名为准校验；文件名无扩展名时回退到 content_type 推断。
    ext = os.path.splitext(file.filename)[1].lower()
    if ext:
        if ext not in ALLOWED_WCSB_EXTS:
            raise HTTPException(status_code=400, detail=WCSB_FORMAT_ERROR_MSG)
    else:
        ext = _CONTENT_TYPE_TO_EXT.get(content_type, "")
        if not ext:
            raise HTTPException(status_code=400, detail=WCSB_FORMAT_ERROR_MSG)

    ensure_storage_dirs()
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")

    # HEIC/HEIF → JPEG（仅对图片生效，文档格式原样保留）
    if ext in (".heic", ".heif"):
        data, converted_ext = normalize_image_bytes(data, max_bytes=MAX_WCSB_SIZE_BYTES)
        if converted_ext:
            ext = converted_ext

    # 校验：文件大小不超过 20MB
    if len(data) > MAX_WCSB_SIZE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"问查算比单文件不能超过 20MB，当前大小为 {len(data) / (1024 * 1024):.1f}MB",
        )

    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(WCSB_IMGS_DIR, filename)
    with open(file_path, "wb") as target:
        target.write(data)

    return f"{WCSB_IMGS_URL_PREFIX}/{filename}"


# ──────────────────────────────── 自动审核 ────────────────────────────────

# 模块级常驻 OCR 实例：避免每次审核都重新加载 PaddleOCR 模型（加载耗时 3-10 秒）
# 首次调用时懒加载，后续复用同一实例，模型常驻内存约 300-400 MB
_ocr_instance = None  # type: ignore — PPOCRv5OCR 实例，懒导入避免顶层依赖 cv2/paddleocr


def _get_ocr():
    """获取常驻 OCR 实例，首次调用时懒加载 PaddleOCR 模型（后续复用）"""
    global _ocr_instance
    if _ocr_instance is None:
        from app.common.logger import setup_ocr_logger
        setup_ocr_logger()  # 首次 OCR 时初始化 OCR 专用日志
        from app.services.ai.ckxs_ocr_service import PPOCRv5OCR  # 使用真实存在的 app.services.ai 包路径
        _ocr_instance = PPOCRv5OCR()
    return _ocr_instance


# 审核结果对应的工单状态
AUDIT_STATUS_PASSED = "已蓄水"              # 审核通过（姓名+手机号命中，或仅手机号命中达到 70 分）
# 「成功态」集合：人工把工单改为这些状态时，需清空 return_reason
# WHY (2026-09-24): 自动审核判「已拒绝」会写入 return_reason；管理员核实后手工改为
#   「已蓄水」时，该原因即过期，会导致管理台/小程序仍显示「未通过」。
AUDIT_SUCCESS_STATUSES = frozenset({"已蓄水"})
AUDIT_STATUS_REJECTED = "已拒绝"            # 姓名与手机号均未命中，回填 return_reason
AUDIT_STATUS_PENDING_REVIEW = "待管理员审批"  # 仅姓名命中（手机号无法核实），需人工介入
AUDIT_STATUS_DUPLICATE = "重复拒绝"          # OCR 查重命中，不入 ocrdata/ocrcheck

# 审核人员字段的系统侧固定值（管理台人工审核会改写为管理员姓名）
SYSTEM_REVIEWER_NAME = "系统审核"

# ── 「已拒绝」工单的生命周期（有意设计，勿加自动清理）──
# 已拒绝工单**不会**自动删除，会一直保留，直到提交人在小程序端「重新提交」。
# 完整链路：
#   1. 自动审核判为已拒绝 → 写入 return_reason（拒绝原因）
#   2. 小程序端「我的工单」展示 return_reason，提交人据此修正后重新上传
#   3. 提交人调 POST /sc_ckxs/{row_id}/resubmit → resubmit_sc_ckxs()
#      在同一事务内：登记附件清理 → 还原关联 WiFi 点位为「任务进行中」→ 删除本工单
#      事务提交后才物理删除附件；失败文件留在清理队列由 file_cleanup_loop 重试
#
# WHY 不加 TTL 自动删除：删除时机由提交人的重新提交动作决定。
#   若按时间自动清理，提交人尚未看到 return_reason 就失去工单与附件，
#   且小程序「重新提交」会直接 404。

# ── OCR 连续失败上限 ──
# WHY (2026-09-23): 审核循环每轮按 id 升序取一条「待处理」记录。若某条记录永久失败
#   又不改变状态，它会被无限重选，导致整个队列永久阻塞——记录 id=270 因 MySQL 1267
#   排序规则异常每 30 秒重试失败，自 2026-09-03 起阻塞 20 天，积压 975 条工单并
#   刷出 1.4 万条错误日志。连续失败达上限后转「待管理员审批」，让队列继续前进。
MAX_AUDIT_RETRIES = 3
# 进程内重试计数，pid 级；重启后重置（给临时性故障留下恢复机会）
_audit_failures: dict[int, int] = {}


def _user_facing_failure_reason(reason: str) -> str:
    """把技术性失败原因转成面向小程序用户的文案。

    WHY (2026-09-23): `return_reason` 通过 schemas 暴露给小程序端，直接写入原始异常
    会泄露服务器绝对路径（如 "Image read Error: /opt/yunshuoa/..."），既不宜面客
    也不利于用户自助处理。此处只输出可行动的用户级提示，技术细节仍写入日志。
    """
    text = reason or ""
    if "Image read Error" in text or "UnidentifiedImageError" in text or "无法解码" in text:
        return "账单图片无法识别（格式不支持或文件已损坏），请重新上传 JPG/PNG 格式的账单截图"
    if "无图片文件" in text or "文件不存在" in text:
        return "未找到上传的账单图片，请重新上传"
    return "账单识别服务暂时异常，请稍后重新提交或联系管理员"


def _mark_audit_failure(db: Session, row: ScCkxsModel, reason: str, detail: dict) -> None:
    """登记一次 OCR 审核失败；达到重试上限后转入人工审批，避免永久占用队头。

    调用方负责 commit。
    """
    ckxs_id = row.id
    count = _audit_failures.get(ckxs_id, 0) + 1
    _audit_failures[ckxs_id] = count
    detail["error_msg"] = reason
    detail["retry"] = count

    if count < MAX_AUDIT_RETRIES:
        detail["status"] = "已跳过"
        logger.warning(
            "OCR 审核失败（第 %d/%d 次，仍留在待处理）: ckxs_id=%s, reason=%s",
            count, MAX_AUDIT_RETRIES, ckxs_id, reason,
        )
        return

    row.work_order_status = AUDIT_STATUS_PENDING_REVIEW
    row.reviewer_name = SYSTEM_REVIEWER_NAME
    # return_reason 面向小程序用户，不得写入服务器路径等技术细节（详见 _user_facing_failure_reason）
    row.return_reason = (
        f"【自动审核】{_user_facing_failure_reason(reason)}"
        f"（连续识别失败 {count} 次，已转人工处理）"
    )
    _sync_wifi_task_status(db, row)
    _audit_failures.pop(ckxs_id, None)
    detail["status"] = AUDIT_STATUS_PENDING_REVIEW
    logger.error(
        "OCR 审核连续失败 %d 次，已转人工审批: ckxs_id=%s, reason=%s",
        count, ckxs_id, reason,
    )


def _resolve_img_path(url_path: str | None, base_dir: str | None = None) -> str | None:
    """将 DB 中存储的相对 URL 还原为宿主机文件路径

    base_dir: 文件所在目录；不传时默认 APP_IMGS_DIR（兼容既有调用）。
              inquiry_comparison_path 等其它字段需显式传入对应目录。
    """
    if not url_path:
        return None
    filename = os.path.basename(url_path.strip("/"))
    if not filename or filename in (".", ".."):
        return None
    return os.path.join(base_dir or APP_IMGS_DIR, filename)


# ── 参与「重复提交检测」的图片字段 ──
# 三元组含义：(路径字段, 指纹字段, 文件存储目录)
#
# 仅含【现场照片】。问查算比单（inquiry_comparison_path）**不参与查重**：
#   实测（2026-09-23，1323 条有图工单）发现问查算比单存在大量复用——
#     单个文件被 13 条工单共用；
#     120 条工单的现场照片与问查算比单是同一个文件。
#   说明它更像共用的表单/模板文件，纳入查重会造成大量误拦
#   （若纳全量跨字段比对，将有 404 条被拦；只查现场照片为 75 条）。
#
# 比对原则：**同字段之间比对**（现场照片只与现场照片比），避免跨字段误判。
DEDUP_IMAGE_FIELDS: tuple[tuple[str, str, str], ...] = (
    ("app_imgs_path", "app_imgs_hash", APP_IMGS_DIR),
)

# 所有需要计算指纹的图片字段（当前与查重范围一致；
# inquiry_comparison_hash 列已预留，如将来需要纳入查重，加到这里即可）
IMAGE_HASH_FIELDS: tuple[tuple[str, str, str], ...] = DEDUP_IMAGE_FIELDS


def _compute_image_hashes(payload: dict) -> dict[str, str]:
    """就 payload 中的各图片字段算出指纹。

    Returns:
        {指纹字段名: 指纹}，仅包含文件存在且读取成功的字段。
    """
    hashes: dict[str, str] = {}
    for path_field, hash_field, base_dir in IMAGE_HASH_FIELDS:
        img_path = _resolve_img_path(payload.get(path_field), base_dir)
        if not img_path or not os.path.isfile(img_path):
            continue
        try:
            hashes[hash_field] = _file_sha256(img_path)
        except OSError as exc:
            # 读文件失败时降级：不记录该字段指纹，不影响工单创建
            logger.warning("计算图片指纹失败: field=%s, err=%s", path_field, exc)
    return hashes


def _file_sha256(path: str) -> str:
    """计算文件内容的 SHA-256（十六进制小写），作为图片查重指纹。

    WHY (2026-09-23): 在 OCR 之前先用图片指纹查重，可跳过约 13 秒的推理开销，
    同时拦住「同一张图配不同表单反复提交」的情形（实测 id 869/870/872/873 为
    同一张图，MD5 完全相同）。十六进制字符串为纯 ASCII，与
    sc_ckxs_ocrcheck.identifier_value 的 ascii_bin 列天然兼容。

    分块读取（1MB），避免大图一次性载入内存。
    """
    digest = hashlib.sha256()
    with open(path, "rb") as fp:
        for chunk in iter(lambda: fp.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sync_wifi_task_status(db: Session, ckxs_row: ScCkxsModel) -> None:
    """根据 CKXS 工单状态同步更新关联的 sc_wifi_data.task_status

    同步规则：
    - work_order_status = '已蓄水'  → task_status = '已蓄水'
    - 其他状态                        → task_status = '任务进行中'

    调用方需自行管理事务（本函数不执行 commit）
    """
    if not ckxs_row.wifi_data_id:
        logger.debug("_sync_wifi_task_status: skip (wifi_data_id is None), ckxs_id=%s", ckxs_row.id)
        return

    wifi_data = db.query(ScWifiData).filter(
        ScWifiData.id == ckxs_row.wifi_data_id
    ).first()
    if not wifi_data:
        logger.warning("_sync_wifi_task_status: sc_wifi_data id=%s not found, ckxs_id=%s", ckxs_row.wifi_data_id, ckxs_row.id)
        return

    mapped = CKXS_TO_WIFI_TASK_STATUS.get(
        ckxs_row.work_order_status,
        "任务进行中",
    )
    old_status = wifi_data.task_status
    wifi_data.task_status = mapped
    wifi_data.updated_at = datetime.now()
    # 工单审核通过（已蓄水）时，同事务升级任务进度：审核中 → 审核通过
    if mapped == "已蓄水":
        _upgrade_progress_on_approval(db, ckxs_row.wifi_data_id)
    logger.info(
        "_sync_wifi_task_status: ckxs_id=%s wifi_data_id=%s work_order_status=%s → task_status %s→%s",
        ckxs_row.id, ckxs_row.wifi_data_id, ckxs_row.work_order_status, old_status, mapped,
    )


# ── OCR 号码归一化 ──

_PHONE_NUMBER_RE = re.compile(r"1[3-9]\d{9}")
# 号码标签前缀：用于剥离「宽带账号0825S****」这类标签与号码之间为空格（无冒号）的写法
_NUMBER_LABEL_RE = re.compile(r"^(?:手机号|宽带帐号|宽带账号|登录号)\s*")
# 打码占位符：平台对号码打码（如 191****6218 / 0825S**********）后，该值无查重价值
_MASK_CHARS = ("*", "＊")


def _is_usable_number(value: str) -> bool:
    """号码是否可用于查重：非空、未打码、且为纯 ASCII（兼容 ascii_bin 列）"""
    return bool(value) and value.isascii() and not any(ch in value for ch in _MASK_CHARS)


# ── 表单信息与图片一致性校验（姓名 / 手机号） ──
# WHY (2026-09-23): 账单页面本身对敏感信息打码，无法做全等比对：
#     姓名   →  高**          （姓可见，名以 * 代替）
#     手机号 →  135****1042    （前 3 位与后 4 位可见）
#   因此按「打码降级」规则匹配：OCR 中为实字符的位必须与库值一致，打码位跳过。

# 打码号码模式：可见数字 + 打码符 + 可见数字（如 135****1042）
_MASKED_PHONE_RE = re.compile(r"(\d{2,})[*＊]{2,}(\d{2,})")


def _phone_matches(db_phone: str, ocr_text: str, min_visible: int = 6) -> bool:
    """手机号打码降级匹配。

    库值: 13800000000        图中: 135****1042       → 前3位+后4位命中
    库值: 13800000000        图中: 189***9280        → 不命中（尾号不符）
    库值: 13800000000        图中: 191***6218        → 不命中（前段不符）

    规则:
      - 未打码：完整号码直接包含即可
      - 已打码：后段必须与库值末尾一致（打码显示保留后 4 位），
                前段须与库值开头一致；容忍 OCR 在前段混入多余前导数字
                （实测 274 号记录图中为 8131****5769，实为 131****5769）
      - 可见数字总数须 >= min_visible，避免金额、验证码等短数字误命中
    """
    phone = re.sub(r"\D", "", db_phone or "")
    if len(phone) != 11 or not ocr_text:
        return False

    # 未打码：完整号码直接包含
    if phone in ocr_text:
        return True

    for before, after in _MASKED_PHONE_RE.findall(ocr_text):
        # 后段必须是库值末尾（打码显示保留后 4 位）
        if len(after) < 4 or not phone.endswith(after):
            continue
        # 前段须与库值开头一致；容忍前导噪声数字
        prefix_ok = phone.startswith(before) or before.endswith(phone[:3])
        if prefix_ok and (len(before) + len(after)) >= min_visible:
            return True

    return False


def _mask_phone(phone: str | None) -> str:
    """手机号打码显示：13800000000 -> 135****1042（用于日志与回退原因）"""
    p = re.sub(r"\D", "", phone or "")
    return f"{p[:3]}****{p[-4:]}" if len(p) == 11 else (phone or "")


def _name_matches(db_name: str, ocr_text: str) -> bool:
    """姓名打码降级匹配。

    库值「高女士」 图中「高**」      → 可见部分「高」，库值以其开头 ✅
    库值「龙远尚」 图中「龙远尚」    → 完整包含 ✅
    库值「高女士」 图中「郭**」      → 可见部分「郭」，库值不以其开头 ❌
    库值「陈」     图中「陈**」      → 单字姓名 + 打码符 ✅
    库值「陈」     图中「主」「餐」  → 单字姓名不得「包含即命中」❌

    规则: 剥离打码符取可见部分，库值以其开头即命中。
          单字姓名禁用「包含即命中」（任意文本含该字都会误命中），
          必须为「该字 + 打码符」形式，或整段文本恰为该字。
    """
    if not db_name or not ocr_text:
        return False

    name = db_name.strip()
    text = ocr_text.strip()
    if not name or not text:
        return False

    # 单字姓名：不用包含匹配（“主”“餐”“用户”等都会误命中）
    if len(name) == 1:
        if text == name:
            return True
        return bool(re.search(re.escape(name) + r"[*＊]+", text))

    # 未打码：整体包含（如图中直接显示完整姓名）
    if name in text:
        return True

    visible = "".join(ch for ch in text if ch not in _MASK_CHARS)
    if not visible:
        return False

    # 打码降级：库值以可见部分开头
    if name.startswith(visible):
        return True

    # 兜底：可见部分较长（>=2 字）且出现在库值中，容忍 OCR 把首字识别偏差
    return len(visible) >= 2 and visible in name


def _build_return_reason(
    contact: dict,
    status: str,
    db_name: str | None,
    db_phone: str | None,
) -> str:
    """生成回退/退回原因文案，写入 sc_ckxs.return_reason，供小程序端展示给提交人。

    文本统一为「【自动审核】...」前缀，便于与人工退回原因区分。
    """
    name = (db_name or "").strip() or "（未填写）"
    phone_disp = _mask_phone(db_phone) or "（未填写）"
    evidence = "；".join(contact.get("reasons") or []) or "图片与表单信息不一致"

    if status == AUDIT_STATUS_REJECTED:
        return (
            f"【自动审核】未通过，工单已拒绝：{evidence}。"
            f"（表单填写：姓名 {name}，手机号 {phone_disp}）"
            "请确认上传本人当月话费账单，核对姓名与手机号后重新提交。"
        )

    # AUDIT_STATUS_PENDING_REVIEW
    name_ev = contact.get("name_evidence") or ""
    if contact.get("name_matched") and not contact.get("phone_matched"):
        return (
            f"【自动审核】需人工核对：图片中仅匹配到关键人姓名「{name}」（识别到 {name_ev}），"
            f"未匹配到手机号 {phone_disp}。请确认账单是否属于本人，或补充含本人号码的账单页。"
        )
    return (
        f"【自动审核】需人工核对：{evidence}。"
        f"（表单填写：姓名 {name}，手机号 {phone_disp}）"
    )


def _match_contact_in_items(db_name: str | None, db_phone: str | None, items: list[dict]) -> dict:
    """在 OCR 原始文本中核对表单填写的姓名与手机号是否出现。

    items: PPOCRv5OCR.predict_texts() 的返回值 [{text, confidence, box}, ...]

    返回:
      {
        "name_matched": bool, "name_skipped": bool, "name_evidence": str,
        "phone_matched": bool, "phone_skipped": bool, "phone_evidence": str,
        "reasons": [str, ...],
      }
    库中字段为空时该项无法校验，记为 skipped。
    最终通过与否由调用方组合 name_matched / phone_matched 决定。
    """
    name = (db_name or "").strip()
    phone = re.sub(r"\D", "", db_phone or "")

    result = {
        "name_matched": False,
        "name_skipped": not bool(name),
        "name_evidence": "",
        "phone_matched": False,
        "phone_skipped": len(phone) != 11,
        "phone_evidence": "",
        "reasons": [],
    }

    for item in items:
        text = item.get("text", "")
        if not result["name_matched"] and not result["name_skipped"] and _name_matches(name, text):
            result["name_matched"] = True
            result["name_evidence"] = text
        if not result["phone_matched"] and not result["phone_skipped"] and _phone_matches(phone, text):
            result["phone_matched"] = True
            result["phone_evidence"] = text
        if (
            (result["name_matched"] or result["name_skipped"])
            and (result["phone_matched"] or result["phone_skipped"])
        ):
            break

    # 组装未命中原因
    if not result["name_skipped"] and not result["name_matched"]:
        result["reasons"].append(f"未找到关键人姓名「{name}」")
    if not result["phone_skipped"] and not result["phone_matched"]:
        result["reasons"].append(f"未找到关键人手机号「{_mask_phone(phone)}」")
    if result["name_skipped"] and result["phone_skipped"]:
        result["reasons"].append("表单未填写关键人姓名与手机号，无法自动核对")

    # 注意：此处不再汇总单一 passed 布尔值。最终判定由调用方按评分口径组合
    # name_matched / phone_matched 得出（见 auto_audit_pending_ckxs 第 3 步）。
    return result


def _normalize_ocr_numbers(details: dict) -> dict:
    """
    从 OCR extract_bill_details 结果中提取并归一化号码。

    details 结构（来自 PPOCRv5OCR.extract_bill_details）:
      - login_phones: [{"index":..., "text":"手机号 登录号: 13800000000", "confidence":..., "source":...}, ...]
      - phones:       [{"index":..., "text":"手机号: 13800000000", "confidence":...}, ...]
      - broadband_accounts: [{"index":..., "text":"宽带账号: 0825SNA2130755451", "confidence":...}, ...]

    Returns:
      {
        "current_login_number": str,   # 最佳登录号（纯号码）
        "mobile_numbers": [str, ...],  # 去重后的手机号列表
        "broadband_accounts": [str, ...],  # 去重后的宽带账号列表
      }
    """
    def _extract_phone(text: str) -> str | None:
        """从 OCR 文本中提取手机号（仅匹配 1 开头的 11 位数字）"""
        text = (text or "").strip()
        m = _PHONE_NUMBER_RE.search(text)
        return m.group(0) if m else None

    def _extract_value_after_colon(text: str) -> str:
        """提取号码值：先剥离标签，再剥离冒号/空白前缀

        WHY (2026-09-23): 原实现仅在存在冒号时才截取冒号后的内容。实拍账单图上
        标签与号码之间是空格（如「宽带账号0825S**********」），无冒号时原实现会把
        「宽带账号」四个中文字符一起返回，该中文值送进 ascii_bin 列的 IN (...) 查询
        会触发 MySQL 1267 并阻塞整个审核队列。
        """
        text = (text or "").strip()
        if ":" in text:
            text = text.split(":", 1)[1]
        elif "：" in text:
            text = text.split("：", 1)[1]
        else:
            text = _NUMBER_LABEL_RE.sub("", text, count=1)
            parts = text.split()
            text = parts[0] if parts else text
        return text.strip().strip(":： ")

    # 1. current_login_number — 从 login_phones 中取最佳匹配
    login_phones = details.get("login_phones") or []
    current_login_number = ""
    best_login = None
    for item in login_phones:
        phone = _extract_phone(item.get("text", ""))
        if phone:
            conf = item.get("confidence", 0)
            if best_login is None or conf > best_login[1]:
                best_login = (phone, conf)
    if best_login:
        current_login_number = best_login[0]

    # 2. mobile_numbers — 从 phones 中提取所有手机号
    phones = details.get("phones") or []
    mobile_numbers: list[str] = []
    seen_phones: set[str] = set()
    for item in phones:
        phone = _extract_phone(item.get("text", ""))
        if phone and phone not in seen_phones:
            seen_phones.add(phone)
            mobile_numbers.append(phone)

    # 如果 login_phone 不在 mobile_numbers 中，自动补充
    if current_login_number and current_login_number not in seen_phones:
        mobile_numbers.append(current_login_number)

    # 3. broadband_accounts — 从 broadband_accounts 中提取账号值
    broadband_items = details.get("broadband_accounts") or []
    broadband_accounts: list[str] = []
    seen_broadband: set[str] = set()
    for item in broadband_items:
        val = _extract_value_after_colon(item.get("text", ""))
        # 丢弃打码值与非 ASCII 值：既无查重价值，也会触发 ascii_bin 列的 1267 错误
        if _is_usable_number(val) and val not in seen_broadband:
            seen_broadband.add(val)
            broadband_accounts.append(val)

    return {
        "current_login_number": current_login_number,
        "mobile_numbers": mobile_numbers,
        "broadband_accounts": broadband_accounts,
    }


def auto_audit_pending_ckxs(db: Session, pass_score: float = 60.0) -> dict:
    """扫描「待处理」的登记记录，每次仅处理一条（按 ID 升序取第一条未处理记录）

    pass_score: 账单评分合格线，**仅供诊断留痕**，不再作为通过与否的判定依据。
                现行判定依据为表单姓名/手机号与图片内容的一致性校验。

    流程（异步版）：
      1. 图片查重（**OCR 之前**，比对图片 SHA-256）
          命中 → '重复拒绝'，直接返回（省去约 13 秒 OCR），不入 ocrdata/ocrcheck
      2. OCR 识别图像 → 原始文本 + 账单行 + 号码
      3. 号码查重：命中 → '重复拒绝'（不入 ocrdata/ocrcheck）
      4. 一致性校验 + 评分判定：
           姓名✅ 手机号✅ → 100 分 → 已蓄水（通过）
           姓名❌ 手机号✅ →  70 分 → 已蓄水（通过）
           姓名✅ 手机号❌ →   0 分 → 待管理员审批（人工核对）
           姓名❌ 手机号❌ →   0 分 → 已拒绝，并回填 return_reason
      5. 通过时保存 OCR 结果（含图片哈希）到 sc_ckxs_ocrdata + sc_ckxs_ocrcheck

    返回处理结果字典（单条记录详情）
    """
    from app.services.sc.sc_ckxs_ocr.sc_ckxs_ocr_service import (
        check_image_duplicate,
        check_ocr_duplicates,
        do_save_ocr_result,
    )

    # 取第一条待处理记录（按 ID 升序）
    row = (
        db.query(ScCkxsModel)
        .filter(ScCkxsModel.work_order_status == "待处理")
        .order_by(ScCkxsModel.id.asc())
        .first()
    )

    if not row:
        return {"processed": False, "reason": "无待处理记录"}

    ckxs_id = row.id
    img_path = _resolve_img_path(row.app_imgs_path)
    detail = {
        "id": ckxs_id,
        "work_order_no": row.work_order_no,
        "status": "",
        "score": None,
        "errors": [],
        "ocr_saved": False,
    }

    if not img_path or not os.path.isfile(img_path):
        # 不直接 return：必须登记失败并提交，否则该记录会被每轮反复选中、永久阻塞队列
        _mark_audit_failure(db, row, "无图片文件或文件不存在", detail)
        db.commit()
        return {"processed": True, "detail": detail}

    # ── 文件类型判定：OCR 只识别图片，视频等其它文件不参与识别 ──
    from app.services.ai.ckxs_ocr_service import detect_media_kind

    media_kind = detect_media_kind(img_path)
    if media_kind != "image":
        if media_kind == "video":
            skip_reason = "现场上传的文件是视频，视频不参与自动识别"
        else:
            skip_reason = "现场文件不是图片，无法自动识别"
        row.work_order_status = AUDIT_STATUS_PENDING_REVIEW
        row.reviewer_name = SYSTEM_REVIEWER_NAME
        row.return_reason = f"【自动审核】{skip_reason}，已转人工核对。"
        _sync_wifi_task_status(db, row)

        detail["status"] = AUDIT_STATUS_PENDING_REVIEW
        detail["errors"] = [skip_reason]
        detail["return_reason"] = row.return_reason
        detail["media_kind"] = media_kind
        db.commit()
        logger.info(
            "OCR 跳过非图片文件（不参与识别）: ckxs_id=%s, kind=%s, path=%s",
            ckxs_id, media_kind, img_path,
        )
        return {"processed": True, "detail": detail}

    ocr = _get_ocr()
    try:
        # ── 第 1 步：图片查重（放在 OCR 之前，命中则跳过整轮推理） ──
        # 比对工单的【全部图片字段】：现场照片 + 问查算比单，任一命中即判重复。
        # 哈希只读文件，耗时毫秒级；相比 OCR 的 ~13 秒几乎无成本。
        image_hashes = _compute_image_hashes({
            "app_imgs_path": row.app_imgs_path,
            "inquiry_comparison_path": row.inquiry_comparison_path,
        })
        dup_source = check_image_hash_duplicate(db, image_hashes, exclude_row_id=ckxs_id)
        if dup_source:
            row.work_order_status = AUDIT_STATUS_DUPLICATE
            row.reviewer_name = SYSTEM_REVIEWER_NAME
            src_desc = _describe_dup_source(dup_source)
            row.return_reason = f"【自动审核】{build_image_dup_message(dup_source)}"
            _sync_wifi_task_status(db, row)

            detail["status"] = AUDIT_STATUS_DUPLICATE
            detail["errors"] = [f"图片重复：{src_desc}"]
            detail["return_reason"] = row.return_reason
            detail["image_hashes"] = image_hashes
            detail["duplicate_source"] = dup_source
            db.commit()
            logger.info(
                "OCR 图片查重命中（跳过识别）: ckxs_id=%s, field=%s, hash=%s, 来源=%s, 来源工单=%s",
                ckxs_id, dup_source.get("field"), (dup_source.get("hash") or "")[:16],
                dup_source.get("source"), dup_source.get("work_order_no") or "未知",
            )
            return {"processed": True, "detail": detail}

        # ── 第 2 步：OCR 识别图像（一次推理同时得到原始文本与账单行） ──
        items = ocr.predict_texts(img_path)
        rows = ocr.filter_bill_rows(items)
        bill_details = ocr.extract_bill_details(rows)
        numbers = _normalize_ocr_numbers(bill_details)

        # ── 第 3 步：号码查重 ──
        # 注意：号码查重依赖 OCR 能读出完整号码。生产账单页面对号码打码
        # （191****6218 / 0825S**********）时提取结果为空，此步骤自然跳过；
        # 该场景的重复提交由第 1 步的图片哈希查重负责拦截。
        if numbers["mobile_numbers"] or numbers["broadband_accounts"]:
            duplicates = check_ocr_duplicates(
                db,
                numbers["mobile_numbers"],
                numbers["broadband_accounts"],
            )
            if duplicates:
                # 查重命中 → '重复拒绝'，不入 ocrdata/ocrcheck
                row.work_order_status = AUDIT_STATUS_DUPLICATE
                row.reviewer_name = SYSTEM_REVIEWER_NAME
                _sync_wifi_task_status(db, row)

                dup_info = ", ".join(
                    f"{'手机号' if d.identifier_type == 1 else '宽带账号'} {d.identifier_value}"
                    for d in duplicates
                )
                row.return_reason = f"【自动审核】存在相同号码，请勿重复提交：{dup_info}"
                detail["status"] = AUDIT_STATUS_DUPLICATE
                detail["errors"] = [f"存在相同号码，已拒绝提交，请重新上传: {dup_info}"]
                detail["return_reason"] = row.return_reason
                detail["score"] = 0.0
                db.commit()
                logger.info(
                    "OCR 查重命中: ckxs_id=%s, 拒绝提交",
                    ckxs_id,
                )
                return {"processed": True, "detail": detail}

        # ── 第 4 步：一致性校验 + 评分判定 ──
        # WHY (2026-09-23): 审核口径为「图片内容是否与表单填写的关键人信息一致」。
        #   账单页面对姓名与手机号打码，故需降级匹配（详见 _name_matches / _phone_matches）。
        # 评分口径（用户 2026-09-23 定）：
        #   姓名 + 手机号 均命中 → 100 分 → 直接通过
        #   仅手机号命中         →  70 分 → 直接通过
        #   仅姓名命中           →   0 分 → 转人工审核
        #   均未命中             →   0 分 → 已拒绝（回填 return_reason）
        contact = _match_contact_in_items(row.contact_name, row.contact_phone, items)
        name_hit = contact["name_matched"]
        phone_hit = contact["phone_matched"]

        if name_hit and phone_hit:
            audit_score, new_status = 100, AUDIT_STATUS_PASSED
        elif phone_hit:
            audit_score, new_status = 70, AUDIT_STATUS_PASSED
        elif name_hit or (contact["name_skipped"] and contact["phone_skipped"]):
            # 仅姓名命中，或表单两项均未填写而无从校验 → 人工介入
            audit_score, new_status = 0, AUDIT_STATUS_PENDING_REVIEW
        else:
            audit_score, new_status = 0, AUDIT_STATUS_REJECTED

        row.work_order_status = new_status
        row.reviewer_name = SYSTEM_REVIEWER_NAME
        # 未通过时回填退回原因；通过时清空历史原因
        row.return_reason = None if new_status == AUDIT_STATUS_PASSED else _build_return_reason(
            contact, new_status, row.contact_name, row.contact_phone
        )
        _sync_wifi_task_status(db, row)

        # 账单识别评分仅作诊断留痕，不参与上述判定
        bill_report = ocr.evaluate_phone_bill(rows)
        bill_score = bill_report.get("total_score", 0)

        detail["status"] = new_status
        detail["audit_score"] = audit_score
        detail["score"] = bill_score
        detail["return_reason"] = row.return_reason
        detail["contact"] = contact
        detail["errors"] = list(contact["reasons"])

        logger.info(
            "OCR 一致性审核: ckxs_id=%s, 姓名=%s(%s), 手机号=%s(%s), 审核分=%s, 判定=%s",
            ckxs_id,
            "命中" if name_hit else ("跳过" if contact["name_skipped"] else "未命中"),
            contact["name_evidence"] or row.contact_name,
            "命中" if phone_hit else ("跳过" if contact["phone_skipped"] else "未命中"),
            contact["phone_evidence"] or _mask_phone(row.contact_phone),
            audit_score,
            new_status,
        )

        # ── 第 5 步：校验通过 → 保存 OCR 结果（含图片哈希，供下轮查重） ──
        if new_status == AUDIT_STATUS_PASSED:
            try:
                do_save_ocr_result(
                    db,
                    page_title="话费账单",
                    current_login_number=numbers["current_login_number"],
                    mobile_numbers=numbers["mobile_numbers"],
                    broadband_accounts=numbers["broadband_accounts"],
                    image_hashes=list(image_hashes.values()),
                    source_work_order_no=row.work_order_no,
                )
                detail["ocr_saved"] = True
                logger.info(
                    "OCR 结果已保存: ckxs_id=%s, login=%s, mobiles=%d, broadband=%d",
                    row.id,
                    numbers["current_login_number"],
                    len(numbers["mobile_numbers"]),
                    len(numbers["broadband_accounts"]),
                )
            except Exception as save_err:
                logger.error("OCR 结果保存失败: ckxs_id=%s, err=%s", row.id, save_err)
                detail["errors"].append(f"OCR 保存失败: {save_err}")

    except Exception as e:
        # SQL 异常（如 MySQL 1267）会污染会话，必须先回滚再改状态；
        # 回滚后实例属性已过期，需重新查询再登记失败，否则读属性会再次抛错。
        db.rollback()
        logger.error("OCR 审核异常: ckxs_id=%s, err=%s", ckxs_id, e)
        fresh = db.query(ScCkxsModel).filter(ScCkxsModel.id == ckxs_id).first()
        if fresh is not None:
            _mark_audit_failure(db, fresh, f"OCR 异常: {e}", detail)
        else:
            detail["status"] = "已跳过"
            detail["error_msg"] = f"OCR 异常: {e}"

    db.commit()
    return {"processed": True, "detail": detail}


def _start_audit_thread():
    """在后台线程中启动审核循环（兼容 gunicorn preload 模式，不依赖 event loop）

    一个线程串行处理两类工单，**先蓄水、后弃降**：
      1. 先取一条「待处理」的蓄水工单审核；若确实处理了，本轮结束
      2. 蓄水无待处理时，再取一条弃降工单审核

    WHY 串行而非两个线程：
      · 两类审核共用同一个 OCR 实例（_get_ocr，模型常驻 300–400 MB），
        并发调用会争抢同一实例，且模型非线程安全；
      · 蓄水的现场照片已积压较多，优先消化。
    """
    import threading
    import time

    from app.core.database import BizSessionLocal
    interval = int(os.getenv("SC_CKXS_AUDIT_INTERVAL_SECONDS", "30"))
    logger.info("auto_audit_loop 启动（后台线程，蓄水→弃降串行），间隔 %d 秒", interval)

    def _loop():
        from app.services.ai.qjgl_ocr_service import auto_audit_pending_qjgl

        while True:
            try:
                db = BizSessionLocal()
                try:
                    # ── 1. 先蓄水 ──
                    result = auto_audit_pending_ckxs(db)
                    if result.get("processed"):
                        detail = result.get("detail", {})
                        logger.info(
                            "OCR 审核完成(蓄水): id=%s, 状态=%s, 得分=%s",
                            detail.get("id"), detail.get("status"), detail.get("score"),
                        )
                    else:
                        # ── 2. 蓄水无待处理 → 再弃降 ──
                        qjgl_result = auto_audit_pending_qjgl(db)
                        if qjgl_result.get("processed"):
                            qd = qjgl_result.get("detail", {})
                            logger.info(
                                "OCR 审核完成(弃降): id=%s, 状态=%s",
                                qd.get("id"), qd.get("status"),
                            )
                except Exception as e:
                    db.rollback()
                    logger.error("auto_audit_loop 异常: %s", e)
                finally:
                    db.close()
            except Exception as e:
                logger.error("auto_audit_loop 外层异常: %s", e)
            time.sleep(interval)

    thread = threading.Thread(target=_loop, daemon=True, name="ocr-audit-loop")
    thread.start()
    return thread


# ── 由 main.py 启动时调用，独立于 asyncio event loop ──
# (不在此处自动启动，避免 gunicorn preload 模式下多次 fork)
