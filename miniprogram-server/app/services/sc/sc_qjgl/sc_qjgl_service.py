"""
弃降管理（sc_qjgl）业务逻辑层
包含 CRUD 操作、文件上传处理和身份证 OCR 识别代理调用
"""
from __future__ import annotations

import logging
import os
import secrets
import time
from typing import Optional

import hashlib
import hmac as _hmac
import json
import uuid as _uuid
from urllib.parse import quote as _quote

import httpx
from fastapi import HTTPException, UploadFile
from sqlalchemy import event, text, update as sql_update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import get_history

from app.models.sc.sc_qjgl import ScQjgl as ScQjglModel
from app.models.sc.sc_wifi import ScWifiData
from app.schemas.sc.sc_qjgl import ScQjglCreate, ScQjglUpdate
from app.services.sc import sc_file_cleanup
from app.services.sc.sc_qjgl.video_compress import schedule_compress
from app.services.sc.sc_shared import clear_dash_wifi_cache

logger = logging.getLogger(__name__)

# ── QJGL 工单状态 → WiFi 任务状态映射（与 Dash 管理端保持一致）──
# 终态原样回写；其余状态（待处理/进行中/审批中/已拒绝等）统一恢复为「任务进行中」
QJGL_TO_WIFI_TASK_STATUS = {
    "待处理": "任务进行中",
    "进行中": "任务进行中",
    "待管理员审批": "任务进行中",
    "已拒绝": "任务进行中",
    "已驳回": "任务进行中",
    "已弃降": "已弃降",
    "已完结": "已完结",
}

# 「成功态」集合：人工把工单改为这些状态时，需清空 return_reason
# WHY (2026-09-24): 自动审核判「已拒绝」会写入 return_reason；管理员核实后手工改为
#   「已弃降」时，该原因即过期，会导致管理台/小程序仍显示「未通过」。
_SUCCESS_STATUSES = frozenset({"已弃降"})
# 「驳回态」：写入 return_reason 时同步追加一条历史（见 update_sc_qjgl）
_REJECTED_STATUSES = frozenset({"已拒绝", "已驳回"})


def append_return_reason_history(raw: str | None, entry: dict) -> str:
    """把一次退回原因追加到历史 JSON 数组，返回新的 JSON 字符串。

    WHY (2026-12-02): return_reason 会被重新提交清空、被再次驳回覆盖，
    历史改存 return_reason_history，保证管理台能回看历次驳回。
    """
    items: list = []
    if raw:
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            parsed = None
        if isinstance(parsed, list):
            items = [item for item in parsed if isinstance(item, dict)]
    items.append(entry)
    return json.dumps(items, ensure_ascii=False)


def _upgrade_qjgl_progress_on_approval(executor, wifi_data_id: int) -> None:
    """工单审核通过（已弃降）时，把任务进度中该点位包含「已弃降」的值（如「已弃降（待审核）」
    等变体）原地升级为「已弃降」。

    只升级不追加：小程序提交时写入的是「已弃降（待审核）」，审核通过后同一条
    变为「已弃降」，避免产生两条重复记录（与 sc_ckxs 的审核中→审核通过同款）。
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
            # 匹配包含「已弃降」的值（待审核/审核中/半角括号等变体），统一升级；已归一化则跳过
            if "已弃降" in v and v != "已弃降":
                point_progress[k] = "已弃降"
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
                "_upgrade_qjgl_progress_on_approval: wifi_data_id=%s task_id=%s 已弃降（待审核）→已弃降",
                wifi_data_id, task_id,
            )


def _remove_latest_visit_progress_on_reject(executor, wifi_data_id: int) -> None:
    """管理员拒绝/驳回弃降工单时，删除该点位最新一次包含「已蓄水/已弃降」的触客记录。

    只删最新一条（提交工单写入的那次触客），其余历史触客保留并保持原顺序；
    同步删除 sc_task_progress_visit 中该次触客的时间记录，保证进度与时间一致。
    与 Dash 管理端逻辑保持一致；executor 为 SQLAlchemy Connection 或 Session。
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
        if not isinstance(point_progress, dict) or not point_progress:
            continue
        # 最新一次 = 落库顺序（即触客顺序）最后一条命中项
        match_key = None
        for k, v in point_progress.items():
            if "已蓄水" in v or "已弃降" in v:
                match_key = k
        if match_key is None:
            continue
        del point_progress[match_key]
        executor.execute(
            text(
                "UPDATE sc_wifi_tasklist SET task_progress_detail = :detail "
                "WHERE id = :task_id"
            ),
            {"detail": json.dumps(progress, ensure_ascii=False), "task_id": task_id},
        )
        executor.execute(
            text(
                "DELETE FROM sc_task_progress_visit "
                "WHERE task_id = :task_id AND point_id = :point_id AND visit_count = :visit_count"
            ),
            {"task_id": task_id, "point_id": point_key, "visit_count": match_key},
        )
        logger.info(
            "_remove_latest_visit_progress_on_reject: wifi_data_id=%s task_id=%s removed=%s",
            wifi_data_id, task_id, match_key,
        )


def _sync_wifi_task_status_via_connection(connection, target: ScQjglModel) -> None:
    """通过 flush 期间的 connection 直接执行 UPDATE，避免 session.query() 导致
    MySQL "Command Out of Sync" (2014) 错误（与 sc_ckxs 同款实现）。"""
    if not target.wifi_data_id:
        return

    mapped_status = QJGL_TO_WIFI_TASK_STATUS.get(target.work_order_status, "任务进行中")
    connection.execute(
        sql_update(ScWifiData)
        .where(ScWifiData.id == target.wifi_data_id)
        .values(
            task_status=mapped_status,
            updated_at=text("CURRENT_TIMESTAMP"),
        )
    )
    logger.info(
        "_sync_wifi_task_status_via_connection: qjgl_id=%s wifi_data_id=%s work_order_status=%s → task_status=%s",
        target.id, target.wifi_data_id, target.work_order_status, mapped_status,
    )
    # 工单审核通过（已弃降）时，同事务升级任务进度：已弃降（待审核）→已弃降
    if mapped_status == "已弃降":
        _upgrade_qjgl_progress_on_approval(connection, target.wifi_data_id)
    # 管理员拒绝/驳回时，删除该点位最新一次包含「已蓄水/已弃降」的触客记录
    if target.work_order_status in ("已拒绝", "已驳回"):
        _remove_latest_visit_progress_on_reject(connection, target.wifi_data_id)


@event.listens_for(ScQjglModel, "after_insert", propagate=False)
def _sync_wifi_task_status_on_insert(mapper, connection, target):
    """新建 QJGL 记录时，若带有 wifi_data_id，立即同步关联 WiFi 任务状态。"""
    _sync_wifi_task_status_via_connection(connection, target)


@event.listens_for(ScQjglModel, "before_update", propagate=False)
def _sync_wifi_task_status_on_update(mapper, connection, target):
    """任何 QJGL work_order_status 变更都同步关联 WiFi 任务状态。"""
    history = get_history(target, "work_order_status")
    if not history.has_changes():
        return
    _sync_wifi_task_status_via_connection(connection, target)


# ── 文件存储目录（宿主机路径） ──
VIDEO_DIR = "/opt/yunshuoa/xcx_data/sc/qjgl/video"
IMGS_DIR = "/opt/yunshuoa/xcx_data/sc/qjgl/imgs"

# ── 对外访问的 URL 前缀（走鉴权 API 端点，不直接暴露静态目录） ──
VIDEO_URL_PREFIX = "/sc_qjgl/files/video"
IMGS_URL_PREFIX = "/sc_qjgl/files/imgs"

# ── Ecloud 身份证 OCR 识别配置 ──
ECLOUD_OCR_URL = "https://ecloud.10086.cn/api/openapi-cardverify/v1/idcard"
# 凭据从 .env [ydy_ocr] 段读取，由 env.py 在启动时加载为环境变量
ECLOUD_APP_KEY = os.getenv("ACCESS_KEY_APP_KEY", "")
ECLOUD_SECRET_KEY = os.getenv("ACCESS_KEY_SECRET_KEY", "")

# ── 允许的 MIME 类型 ──
ALLOWED_VIDEO_TYPES = frozenset({
    "video/mp4",
    "video/quicktime",      # .mov
    "video/x-msvideo",       # .avi
    "video/webm",
    "video/x-matroska",      # .mkv
    "video/mpeg",
    "video/3gpp",
})

ALLOWED_IMAGE_TYPES = frozenset({
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/tiff",
})

# 现场照片允许图片类型
ALLOWED_IMGS_TYPES = ALLOWED_IMAGE_TYPES

_CONTENT_TYPE_TO_EXT: dict[str, str] = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-msvideo": ".avi",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
    "video/mpeg": ".mpg",
    "video/3gpp": ".3gp",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/tiff": ".tiff",
}

# ── 文件上传安全限制 ──
# WHY: 防止用户上传恶意文件（过大/类型伪造/内容危险）
# 现场视频压缩前常见 100~500MB，故上限放宽到 510MB；Nginx 侧
# location ^~ /api/sc_qjgl/upload/ 已同步设为 client_max_body_size 510m。
# 落盘后由 video_compress 后台压缩（默认 CRF 26 / 长边 1080），
# 压缩达标即原子替换原文件，磁盘实际占用远小于上传体积。
MAX_VIDEO_SIZE_BYTES = int(
    float(os.getenv("SC_QJGL_VIDEO_MAX_MB", "510")) * 1024 * 1024
)
MAX_IMAGE_SIZE_BYTES = 20 * 1024 * 1024   # 20 MB 图片上限
MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024    # 50 MB 通用文件上限

# 魔数签名白名单（文件头字节 → 预期 MIME 类型）
# 防止 Content-Type 伪造攻击
_MAGIC_SIGNATURES: dict[bytes, frozenset[str]] = {
    # JPEG
    b'\xff\xd8\xff': frozenset({"image/jpeg", "image/jpg"}),
    # PNG
    b'\x89PNG\r\n\x1a\n': frozenset({"image/png"}),
    # GIF
    b'GIF89a': frozenset({"image/gif"}),
    b'GIF87a': frozenset({"image/gif"}),
    # WebP
    b'RIFF': frozenset({"image/webp"}),  # 需进一步检查 WEBP 标识
    # BMP
    b'BM': frozenset({"image/bmp"}),
    # TIFF
    b'II*\x00': frozenset({"image/tiff"}),
    b'MM\x00*': frozenset({"image/tiff"}),
    # MP4 / MOV：同为 ISOBMFF 容器，前 3 字节为 0x000000，第 4 字节起是 box 长度
    # WHY 合并：两者魔数完全相同，写成两个相同的 dict key 会让后值覆盖前值，
    #   导致所有 mp4 都被判成 video/quicktime 而误报"魔数不匹配"。
    b'\x00\x00\x00': frozenset({"video/mp4", "video/quicktime"}),
    # WebM
    b'\x1aE\xdf\xa3': frozenset({"video/webm"}),
    # AVI
    b'RIFF': frozenset({"video/x-msvideo", "video/avi"}),
}


async def _validate_upload_file(
    file: UploadFile,
    allowed_mime_types: frozenset,
    max_size: int,
) -> bytes:
    """统一的文件上传安全校验

    校验项：
    1. MIME 类型白名单
    2. 文件大小限制
    3. 魔数签名验证（防 Content-Type 伪造）

    返回文件内容字节，校验失败抛出 HTTPException。
    """
    # 1. MIME 类型校验
    content_type = (file.content_type or "").lower()
    if content_type not in allowed_mime_types:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件类型: {content_type}",
        )

    # 2. 读取文件内容
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")

    # 3. 文件大小校验
    if len(data) > max_size:
        raise HTTPException(
            status_code=400,
            detail=f"文件过大: {len(data)} bytes (上限 {max_size} bytes)",
        )

    # 4. 魔数签名校验（防 Content-Type 伪造）
    _verify_magic_bytes(data, content_type)

    return data


def _verify_magic_bytes(data: bytes, declared_mime: str) -> None:
    """校验文件头魔数与声明的 MIME 类型是否匹配

    如果魔数签名库中找不到匹配项，仅记录警告不拒绝（兼容非标准格式）。
    """
    if len(data) < 4:
        return  # 文件太小，无法校验魔数

    for magic, expected_mimes in _MAGIC_SIGNATURES.items():
        magic_len = len(magic)
        if magic_len > len(data):
            continue
        if data[:magic_len] == magic:
            # WebP 特殊处理：RIFF 头需要进一步确认 WEBP 标识
            if magic == b'RIFF' and declared_mime in expected_mimes:
                if len(data) >= 12 and data[8:12] == b'WEBP':
                    return  # 确认为 WebP
                if declared_mime == "image/webp":
                    raise HTTPException(
                        status_code=400,
                        detail="文件魔数签名与声明的 MIME 类型不匹配: 非 WebP 文件伪装为 image/webp",
                    )
            if declared_mime in expected_mimes:
                return
            # 魔数匹配但类型不匹配 → 可能的伪造攻击
            raise HTTPException(
                status_code=400,
                detail=f"文件魔数签名与声明的 MIME 类型不匹配: 文件实际为 {expected_mimes}, 声明为 {declared_mime}",
            )

    # 未匹配到已知魔数 → 允许通过但记录日志（某些格式没有固定魔数）
    logger.info(
        "upload_magic_unknown content_type=%s size=%d first_bytes=%s",
        declared_mime,
        len(data),
        data[:8].hex(),
    )


def ensure_storage_dirs() -> None:
    """确保文件存储目录存在"""
    os.makedirs(VIDEO_DIR, exist_ok=True)
    os.makedirs(IMGS_DIR, exist_ok=True)


def _get_ext(client_ext: str, content_type: str) -> str:
    """根据文件扩展名和 content_type 确定最终扩展名"""
    ext = client_ext
    if not ext or ext == ".":
        ext = _CONTENT_TYPE_TO_EXT.get(content_type.lower(), "")
    return ext.lower()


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

def list_sc_qjgl(
    db: Session,
    page_num: int = 1,
    page_size: int = 20,
    keyword: Optional[str] = None,
    submitter_phone: Optional[str] = None,
    work_order_status: Optional[str] = None,
) -> dict:
    """分页查询弃降管理登记记录

    支持关键词搜索（工单号/本网号码/客户姓名）和精确过滤
    """
    page_num = max(page_num, 1)
    page_size = min(max(page_size, 1), 100)

    base_query = db.query(ScQjglModel)

    # 关键词搜索：匹配工单号、本网号码、客户姓名
    if keyword and keyword.strip():
        like = f"%{keyword.strip()}%"
        from sqlalchemy import or_
        base_query = base_query.filter(
            or_(
                ScQjglModel.work_order_no.like(like),
                ScQjglModel.local_number.like(like),
                ScQjglModel.customer_name.like(like),
            )
        )

    # 提交人手机号精确过滤
    if submitter_phone and submitter_phone.strip():
        base_query = base_query.filter(
            ScQjglModel.submitter_phone == submitter_phone.strip()
        )

    # 工单状态精确过滤
    if work_order_status and work_order_status.strip():
        base_query = base_query.filter(
            ScQjglModel.work_order_status == work_order_status.strip()
        )

    total = base_query.count()
    rows = (
        base_query.order_by(ScQjglModel.id.desc())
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


def get_sc_qjgl(db: Session, row_id: int) -> Optional[ScQjglModel]:
    """根据ID获取单条记录"""
    return db.query(ScQjglModel).filter(ScQjglModel.id == row_id).first()


def create_sc_qjgl(db: Session, data: ScQjglCreate) -> ScQjglModel:
    """创建弃降管理登记记录"""
    payload = data.model_dump(exclude_unset=True)
    # 根据 wifi_data_id 自动回填 WiFi 冗余字段
    _populate_wifi_fields(db, payload)
    row = ScQjglModel(**payload)
    db.add(row)
    db.commit()
    db.refresh(row)
    # 状态同步后清除 Dash WiFi 列表缓存
    if row.wifi_data_id:
        clear_dash_wifi_cache()
    return row


def _collect_replaced_attachment_files(
    row: ScQjglModel, update_dict: dict
) -> list[tuple[str, str | None]]:
    """收集因 PUT 覆盖而被替换掉的旧照片/视频（仅登记，不在此处删文件）

    WHY (2026-11-25): 重提改为「原单更新」后，小程序用 PUT 写入新附件路径，
      旧文件不再被任何记录引用。若不登记清理，磁盘会永久残留。
      只删除「旧有新无」的文件：新路径里仍保留的旧图不会被误删。
    """
    files: list[tuple[str, str | None]] = []

    if "video_path" in update_dict:
        old_video = (row.video_path or "").strip()
        new_video = (update_dict.get("video_path") or "").strip()
        if old_video and old_video != new_video:
            files.append((VIDEO_DIR, old_video))

    if "image_paths" in update_dict:
        old_images = sc_file_cleanup.parse_image_paths(row.image_paths)
        raw_new = update_dict.get("image_paths")
        new_images = (
            set(sc_file_cleanup.parse_image_paths(raw_new))
            if isinstance(raw_new, str)
            else set()
        )
        files.extend((IMGS_DIR, p) for p in old_images if p not in new_images)

    return files


def update_sc_qjgl(db: Session, row_id: int, data: ScQjglUpdate) -> Optional[ScQjglModel]:
    """更新弃降管理登记记录（部分字段更新）"""
    row = db.query(ScQjglModel).filter(ScQjglModel.id == row_id).first()
    if not row:
        return None
    update_dict = data.model_dump(exclude_unset=True)
    # 若提供了 wifi_data_id，自动回填 WiFi 冗余字段
    if "wifi_data_id" in update_dict:
        _populate_wifi_fields(db, update_dict)

    # 人工把状态改为成功态时，清空自动审核留下的退回原因。
    # WHY (2026-09-24): 自动审核判「已拒绝」会写入 return_reason；管理员核实后
    #   手工改为「已弃降」时，该原因即成为过期信息，会让管理台与小程序仍显示
    #   「未通过」，与实际状态矛盾。与蓄水口径保持一致。
    if update_dict.get("work_order_status") in _SUCCESS_STATUSES:
        update_dict["return_reason"] = None

    # 驳回时把原因追加进历史（只追加不覆盖，通过/其它状态不动）
    if (
        update_dict.get("work_order_status") in _REJECTED_STATUSES
        and (update_dict.get("return_reason") or "").strip()
    ):
        update_dict["return_reason_history"] = append_return_reason_history(
            row.return_reason_history,
            {
                "time": time.strftime("%Y-%m-%d %H:%M:%S"),
                "reason": update_dict["return_reason"].strip(),
                "reviewer": getattr(row, "reviewer_name", None) or "系统审核",
                "status": update_dict["work_order_status"],
                "source": "admin",
            },
        )

    # 附件被覆盖时，把旧文件登记进清理队列（同一事务，回滚则不删）
    cleanup_rows = sc_file_cleanup.enqueue_cleanup_rows(
        db,
        biz_type="qjgl",
        work_order_id=row.id,
        work_order_no=row.work_order_no,
        wifi_data_id=row.wifi_data_id,
        files=_collect_replaced_attachment_files(row, update_dict),
    )

    for key, value in update_dict.items():
        setattr(row, key, value)
    db.commit()
    db.refresh(row)
    # 事务提交后立即清理被替换的旧附件；失败文件留在队列由后台补偿重试
    if cleanup_rows:
        sc_file_cleanup.try_process_rows(db, cleanup_rows)
    # 状态变化同步后清除 Dash WiFi 列表缓存（如点位已弃降）
    if row.wifi_data_id:
        clear_dash_wifi_cache()
    return row


def delete_sc_qjgl(db: Session, row_id: int) -> bool:
    """删除弃降管理登记记录，同时登记关联附件清理（事务提交后物理删除）"""
    row = db.query(ScQjglModel).filter(ScQjglModel.id == row_id).first()
    if not row:
        return False

    # image_paths 为 JSON 数组，逐张解析后再登记清理
    files: list[tuple[str, str | None]] = [(VIDEO_DIR, row.video_path)]
    files.extend(
        (IMGS_DIR, p) for p in sc_file_cleanup.parse_image_paths(row.image_paths)
    )

    # 同一事务内登记待清理附件：提交成功才允许物理删除，
    # 避免事务回滚后出现"工单还在、文件已丢"
    cleanup_rows = sc_file_cleanup.enqueue_cleanup_rows(
        db,
        biz_type="qjgl",
        work_order_id=row.id,
        work_order_no=row.work_order_no,
        wifi_data_id=row.wifi_data_id,
        files=files,
    )

    db.delete(row)
    db.commit()

    # 事务提交后立即清理物理文件；失败文件留在队列，由后台补偿循环重试
    sc_file_cleanup.try_process_rows(db, cleanup_rows)
    return True


def resubmit_sc_qjgl(db: Session, row_id: int, current_user_phone: str) -> dict:
    """重新提交被拒绝的弃降管理工单（小程序端"重新提交"）—— 原单原地重提

    在同一数据库事务中完成：
    1. 锁定并校验工单：状态必须是"已拒绝/已驳回"，且只能操作本人提交的工单
    2. 状态原地回退为「待管理员审批」：清空退回原因与审核人；
       **不重跑 OCR 自动审核**（自动审核只捞「待处理」状态的工单）
    3. 还原关联 WiFi 点位：task_status → 任务进行中、清空 finished_at，
       使点位立即重新出现在待办工单中
    4. 保留原记录与旧附件：id / work_order_no / create_time 均不变，
       小程序随后用 PUT /sc_qjgl/{id} 覆盖新照片/视频与表单字段
       （被替换掉的旧附件由 update_sc_qjgl 登记进清理队列）

    WHY (2026-11-25): 原实现会删除被拒工单，由小程序重新 POST 一条新工单，
      导致工单号与 id 全部变化，管理端无法按同一工单追溯「拒绝 → 重提」历史。
    """
    row = (
        db.query(ScQjglModel)
        .filter(ScQjglModel.id == row_id)
        .with_for_update()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    if row.work_order_status not in ("已拒绝", "已驳回"):
        raise HTTPException(status_code=400, detail="该工单不是退回状态")
    if row.submitter_phone and row.submitter_phone != (current_user_phone or ""):
        raise HTTPException(status_code=403, detail="无权操作该工单")

    # commit 后 ORM 对象失效，日志所需字段先取出来
    wifi_data_id = row.wifi_data_id
    work_order_no = row.work_order_no
    previous_status = row.work_order_status
    previous_return_reason = row.return_reason

    # 原地回退状态：转人工复核，不参与 OCR 自动审核
    row.work_order_status = "待管理员审批"
    row.return_reason = None
    row.reviewer_name = None

    # 还原关联 WiFi 点位（task_status 另由 before_update ORM 事件同步；
    # 这里显式清空 finished_at，保证点位立即重新出现在待办工单）
    if wifi_data_id:
        db.execute(
            sql_update(ScWifiData)
            .where(ScWifiData.id == wifi_data_id)
            .values(
                task_status="任务进行中",
                finished_at=None,
            )
        )

    db.commit()

    logger.info(
        "sc_qjgl_resubmit biz_type=qjgl work_order_id=%s work_order_no=%s "
        "wifi_data_id=%s status=%s→待管理员审批 previous_reason=%r "
        "wifi_restore_result=%s attachments=kept",
        row_id,
        work_order_no,
        wifi_data_id,
        previous_status,
        previous_return_reason,
        "restored" if wifi_data_id else "skipped_no_wifi_data_id",
    )

    # 清除 Dash WiFi 列表缓存，确保点位立即重新出现在待办工单
    if wifi_data_id:
        clear_dash_wifi_cache()

    return {
        "record_id": row_id,
        "work_order_no": work_order_no,
        "work_order_status": "待管理员审批",
        "wifi_data_id": wifi_data_id,
        "task_status": "任务进行中",
    }


# ──────────────────────────────── 文件上传 ────────────────────────────────

_VIDEO_CHUNK_SIZE = 1024 * 1024


def _safe_unlink(path: str) -> None:
    """尽力删除临时文件，失败仅告警"""
    try:
        if os.path.isfile(path):
            os.remove(path)
    except OSError as exc:
        logger.warning("upload_video 清理临时文件失败 path=%s: %s", path, exc)


async def upload_video(file: UploadFile) -> str:
    """上传现场视频 - 流式落盘 + 安全校验 + 触发后台压缩

    校验：MIME白名单 + 文件大小(510MB) + 魔数签名防伪造

    WHY 流式写盘：单文件上限 510MB，一次性 ``await file.read()`` 会占用
    同等大小的内存，多人并发上传极易 OOM；改为分块写入 ``.part`` 临时文件，
    校验通过后 ``os.replace`` 原子改名，扫描逻辑不会看到半个文件。

    WHY 统一 .mp4：后台压缩固定输出 mp4 容器，扩展名与内容保持一致，
    FileResponse 才会返回 video/mp4，小程序 / iOS 兼容性最好。
    """
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="缺少文件")

    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_VIDEO_TYPES:
        raise HTTPException(
            status_code=400, detail=f"不支持的文件类型: {content_type}"
        )

    ensure_storage_dirs()
    filename = f"{int(time.time())}_{secrets.token_hex(6)}.mp4"
    final_path = os.path.join(VIDEO_DIR, filename)
    part_path = final_path + ".part"

    total = 0
    head = b""
    try:
        with open(part_path, "wb") as target:
            while True:
                chunk = await file.read(_VIDEO_CHUNK_SIZE)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_VIDEO_SIZE_BYTES:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"文件过大: 超过 {MAX_VIDEO_SIZE_BYTES} bytes "
                            f"(上限 {MAX_VIDEO_SIZE_BYTES // (1024 * 1024)} MB)"
                        ),
                    )
                if len(head) < 8:
                    head += chunk[: 8 - len(head)]
                target.write(chunk)

        if total == 0:
            raise HTTPException(status_code=400, detail="文件为空")

        # 魔数校验只依赖前 8 字节，无需保留全量内容
        _verify_magic_bytes(head, content_type)
        os.replace(part_path, final_path)
    except HTTPException:
        _safe_unlink(part_path)
        raise
    except Exception as exc:
        _safe_unlink(part_path)
        logger.error("upload_video 落盘失败 filename=%s: %s", filename, exc)
        raise HTTPException(status_code=500, detail="视频保存失败") from exc
    finally:
        try:
            await file.close()
        except Exception:
            pass

    # 后台压缩，不阻塞本次响应；拿不到锁会自动落到兜底扫描
    schedule_compress()

    logger.info(
        "upload_video 完成 filename=%s size=%.2fMB", filename, total / 1048576
    )
    return f"{VIDEO_URL_PREFIX}/{filename}"


async def upload_image(file: UploadFile) -> str:
    """上传现场照片 - 安全校验后存储

    校验：MIME白名单 + 文件大小(20MB) + 魔数签名防伪造
    """
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="缺少文件")

    # 统一安全校验（MIME + 大小 + 魔数）
    data = await _validate_upload_file(file, ALLOWED_IMGS_TYPES, MAX_IMAGE_SIZE_BYTES)

    ensure_storage_dirs()
    content_type = (file.content_type or "").lower()
    ext = _get_ext(os.path.splitext(file.filename)[1], content_type)
    if not ext:
        raise HTTPException(status_code=400, detail="不支持的图片类型")

    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(IMGS_DIR, filename)
    with open(file_path, "wb") as target:
        target.write(data)

    return f"{IMGS_URL_PREFIX}/{filename}"


# ──────────────────────────────── 身份证 OCR 识别代理 ────────────────────────────────

def _percent_encode(encode_str: str) -> str:
    """Ecloud SDK 百分编码：符合 RFC 3986，替换 +/*/~"""
    encoded = _quote(str(encode_str), safe="")
    encoded = encoded.replace("+", "%20")
    encoded = encoded.replace("*", "%2A")
    encoded = encoded.replace("%7E", "~")
    return encoded


def _ecloud_sign(http_method: str, access_key: str, secret_key: str, api_path: str) -> dict:
    """
    Ecloud API 网关签名生成（参照官方 Python SDK Signature.py）

    签名规则：
    1. 参数按 key 字典序排序（除 Signature）
    2. 拼接为 key1=value1&key2=value2 格式
    3. 构造待签名字符串：HTTP方法\n百分编码路径\nSHA256(排序后的查询字符串)
    4. HMAC-SHA1(key="BC_SIGNATURE&"+SecretKey, data=待签名字符串)
    5. 结果为 hex digest
    """
    # 生成 ISO 8601 格式时间戳（本地时间）
    timestamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.localtime())
    nonce = str(_uuid.uuid4())

    # 构造查询参数（除 Signature 外）
    params = {
        "AccessKey": access_key,
        "Timestamp": timestamp,
        "SignatureMethod": "HmacSHA1",
        "SignatureNonce": nonce,
        "SignatureVersion": "V2.0",
    }

    # 按 key 排序
    sorted_params = sorted(params.items())
    # 拼接查询字符串
    canonicalized_qs = "&".join(
        f"{_percent_encode(k)}={_percent_encode(v)}" for k, v in sorted_params
    )

    # 构造待签名字符串
    string_to_sign = (
        http_method.upper() + "\n"
        + _percent_encode(api_path) + "\n"
        + hashlib.sha256(canonicalized_qs.encode("utf-8")).hexdigest()
    )

    # HMAC-SHA1 签名（密钥为 BC_SIGNATURE& + SecretKey）
    key = ("BC_SIGNATURE&" + secret_key).encode("utf-8")
    signature = _hmac.new(key, string_to_sign.encode("utf-8"), hashlib.sha1).hexdigest()

    # 返回完整查询参数
    params["Signature"] = signature
    return params


def _clean_image_base64(image_base64: str) -> str:
    """
    清洗前端传入的 Base64 图片字符串

    前端可能传入带 data:image/xxx;base64, 前缀的字符串，
    Ecloud API 需要纯 Base64，此处做兼容处理。
    """
    if not image_base64:
        return ""
    # 兼容 data:image/jpeg;base64,xxx 或 data:image/png;base64,xxx 格式
    if "," in image_base64 and image_base64.startswith("data:"):
        _, base64_part = image_base64.split(",", 1)
        return base64_part.strip()
    return image_base64.strip()


async def idcard_recognize_proxy(image_base64: str) -> dict:
    """
    代理转发身份证 OCR 识别请求到 Ecloud 平台

    使用 [ydy_ocr] 配置的 AppKey/SecretKey 进行鉴权，
    透传前端 Base64 图片到 Ecloud API，直接返回原始响应供前端解析。
    """
    if not ECLOUD_APP_KEY or not ECLOUD_SECRET_KEY:
        raise HTTPException(
            status_code=500,
            detail="OCR 服务未配置（缺少 Ecloud 鉴权凭据）",
        )

    # 清洗 Base64：兼容前端可能的 data:image/xxx;base64, 前缀
    clean_image = _clean_image_base64(image_base64)
    logger.info("OCR proxy: image base64 length=%d, first 20 chars=%s", len(clean_image), clean_image[:20])

    # Ecloud API 网关鉴权：AccessKey + Timestamp + Signature 等查询参数
    # API 路径（不含域名，用于签名计算）
    api_path = "/api/openapi-cardverify/v1/idcard"
    params = _ecloud_sign("POST", ECLOUD_APP_KEY, ECLOUD_SECRET_KEY, api_path)

    headers = {
        "Content-Type": "application/json",
    }
    payload = {"image": clean_image}

    # 使用 httpx 异步客户端发起代理请求，设置合理超时防止上游卡死
    async with httpx.AsyncClient(timeout=httpx.Timeout(30.0)) as client:
        try:
            resp = await client.post(ECLOUD_OCR_URL, json=payload, headers=headers, params=params)
            resp.raise_for_status()
            return resp.json()
        except httpx.TimeoutException:
            logger.error("OCR proxy timeout after 30s")
            raise HTTPException(status_code=504, detail="OCR 识别超时，请稍后重试")
        except httpx.HTTPStatusError as e:
            # 记录 Ecloud 返回的完整错误信息，方便排查
            resp_text = e.response.text[:500] if e.response.text else "(empty)"
            logger.error(
                "OCR upstream error: status=%s, body=%s, req_url=%s",
                e.response.status_code,
                resp_text,
                ECLOUD_OCR_URL,
            )
            raise HTTPException(
                status_code=502,
                detail=f"OCR 上游服务异常（{e.response.status_code}）: {resp_text[:200]}",
            )
        except httpx.RequestError as e:
            logger.error("OCR proxy network error: %s", str(e))
            raise HTTPException(status_code=502, detail="OCR 服务网络异常，请稍后重试")
