"""
蓝军收集 / 取证收集 公共业务逻辑

覆盖《蓝军收集与取证收集-后端接口改造说明》中的公共能力：
- 应用权限校验（sys_app + sys_app_permission）
- 回执号原子分配（INT/EVD-YYYYMMDD-0001）
- X-Idempotency-Key 幂等登记
- 附件上传、限额校验、绑定、鉴权读取、未绑定过期清理
- 管理端列表 / 详情 / 审查 / 软删除
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta
from typing import Iterable, Optional
from zoneinfo import ZoneInfo

from fastapi import HTTPException, UploadFile
from sqlalchemy import func, or_, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import SharedSessionLocal
from app.core.security import SECRET_KEY
from app.core.user_roles import is_admin_user
from app.models.sc.sc_collection import (
    ScCollectionFile,
    ScCollectionFileBind,
    ScCollectionIdempotency,
)
from app.models.sc.sc_ljsj import ScLjsj
from app.models.sc.sc_qzsj import ScQzsj
from app.models.sc.sc_qzsj_attachment import ScQzsjAttachment
from app.models.user import User

logger = logging.getLogger(__name__)

# ──────────────────────────────── 基础常量 ────────────────────────────────

APP_ZONE = ZoneInfo(os.getenv("APP_TIMEZONE") or "Asia/Shanghai")

MODULE_LJSJ = "ljsj"
MODULE_QZSJ = "qzsj"

MODULE_CONFIG: dict[str, dict] = {
    MODULE_LJSJ: {
        "name": "蓝军收集",
        "app_ids": ("ljsj", "collection-intel"),
        "path": "/pages/app/sc/LJSJ/index",
        "category": "intel",
        "receipt_prefix": "INT",
        # 工单编号格式：sc_lgsj_YYYYMMDDHHmmssNN（后缀为两位随机数）
        "receipt_no_prefix": "sc_lgsj_",
    },
    MODULE_QZSJ: {
        "name": "取证收集",
        "app_ids": ("qzsj", "collection-evidence"),
        "path": "/pages/app/sc/QZSJ/index",
        "category": "evidence",
        "receipt_prefix": "EVD",
        "receipt_no_prefix": "sc_qzsj_",
    },
}

CATEGORY_TO_MODULE = {"intel": MODULE_LJSJ, "evidence": MODULE_QZSJ}
MODULE_TO_CATEGORY = {MODULE_LJSJ: "intel", MODULE_QZSJ: "evidence"}

STATUS_SUBMITTED = "submitted"
STATUS_REVIEWED = "reviewed"
VALID_STATUSES = (STATUS_SUBMITTED, STATUS_REVIEWED)

FILE_STATUS_UNBOUND = "unbound"
FILE_STATUS_BOUND = "bound"
FILE_STATUS_DELETED = "deleted"

MiB = 1024 * 1024
MAX_IMAGE_BYTES = 10 * MiB
MAX_VIDEO_BYTES = 500 * MiB
MAX_DOCUMENT_BYTES = 20 * MiB

LJSJ_MAX_TOTAL = 10
LJSJ_MAX_IMAGES = 9
LJSJ_MAX_DOCUMENTS = 5
QZSJ_MIN_TOTAL = 1
QZSJ_MAX_TOTAL = 5

# ── 附件磁盘布局 ──
#   {UPLOAD_ROOT}/ljsj/img/   蓝军 · 图片
#   {UPLOAD_ROOT}/ljsj/file/  蓝军 · 文档
#   {UPLOAD_ROOT}/qzsj/img/   取证 · 图片
#   {UPLOAD_ROOT}/qzsj/video/ 取证 · 视频
# 数据库只存相对路径 storage_key（如 "ljsj/img/3f2b9c....jpg"），
# 真实磁盘绝对路径由 file_abs_path() 用 UPLOAD_ROOT + storage_key 还原，
# 绝不出现在任何接口响应中。
UPLOAD_ROOT = (
    os.getenv("SC_COLLECTION_UPLOAD_DIR")
    or "/opt/yunshuoa/xcx_data/sc"
).rstrip("/")

# 业务模块 → 磁盘一级目录（与 MODULE_CONFIG 的 module 一致）
MODULE_UPLOAD_DIRS: dict[str, str] = {
    MODULE_LJSJ: "ljsj",
    MODULE_QZSJ: "qzsj",
}

# 文件类型 → 磁盘二级目录
KIND_UPLOAD_DIRS: dict[str, str] = {
    "image": "img",
    "document": "file",
    "video": "video",
}


def upload_dir_for(module: str, kind: str) -> str:
    """返回「模块 + 类型」附件目录绝对路径（不存在时自动创建）。

    例：upload_dir_for("ljsj", "image") → .../xcx_data/sc/ljsj/img
    """
    module = normalize_module(module)
    kind_dir = KIND_UPLOAD_DIRS.get(kind)
    if kind_dir is None:
        raise _http_error(415, f"未知文件类型: {kind}", "UNSUPPORTED_FILE_TYPE")
    dir_path = os.path.join(UPLOAD_ROOT, MODULE_UPLOAD_DIRS[module], kind_dir)
    os.makedirs(dir_path, exist_ok=True)
    return dir_path


def ensure_upload_dirs() -> None:
    """启动时创建各模块/类型的附件目录，避免首次上传才建目录。"""
    for module in MODULE_UPLOAD_DIRS:
        for kind in KIND_UPLOAD_DIRS:
            try:
                upload_dir_for(module, kind)
            except Exception as exc:  # noqa: BLE001 - 创建失败不阻断服务启动
                logger.warning(
                    "sc_collection_ensure_dir_failed module=%s kind=%s error=%s",
                    module, kind, exc,
                )

PREVIEW_URL_TTL_SECONDS = int(os.getenv("SC_COLLECTION_PREVIEW_TTL") or 600)
UNBOUND_EXPIRE_HOURS = int(os.getenv("SC_COLLECTION_UNBOUND_EXPIRE_HOURS") or 24)
IDEMPOTENCY_KEY_MAX_LENGTH = 64
UNBOUND_CLEANUP_INTERVAL_SECONDS = int(
    os.getenv("SC_COLLECTION_CLEANUP_INTERVAL_SECONDS") or 3600
)

CONTENT_ROUTE_PREFIX = "/sc_collection/files"
# 管理端（Dash）预览地址前缀：attachment_paths 中 path 字段统一使用该格式，
# 保证小程序端与管理端回写的内容完全一致。
MANAGE_PREVIEW_PATH_PREFIX = "/api/sc/system/sc_collection/file"

# MIME → 扩展名
IMAGE_MIME_EXT: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/tiff": ".tiff",
}
VIDEO_MIME_EXT: dict[str, str] = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-msvideo": ".avi",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
    "video/mpeg": ".mpg",
    "video/3gpp": ".3gp",
}
DOCUMENT_MIME_EXT: dict[str, str] = {
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "text/plain": ".txt",
    "text/csv": ".csv",
    "application/zip": ".zip",
    "application/x-zip-compressed": ".zip",
    "application/x-rar-compressed": ".rar",
    "application/vnd.rar": ".rar",
    "application/x-7z-compressed": ".7z",
}

# 扩展名 → (类型, 规范化 MIME)
EXT_KIND: dict[str, tuple[str, str]] = {}
for _mime, _ext in IMAGE_MIME_EXT.items():
    EXT_KIND.setdefault(_ext, ("image", "image/jpeg" if _ext == ".jpg" else _mime))
for _mime, _ext in VIDEO_MIME_EXT.items():
    EXT_KIND.setdefault(_ext, ("video", _mime))
for _mime, _ext in DOCUMENT_MIME_EXT.items():
    EXT_KIND.setdefault(_ext, ("document", _mime))

_IMAGE_MAGIC = (
    b"\xff\xd8\xff",
    b"\x89PNG\r\n\x1a\n",
    b"GIF89a",
    b"GIF87a",
    b"BM",
    b"II*\x00",
    b"MM\x00*",
)
_DOCUMENT_MAGIC = {
    ".pdf": (b"%PDF",),
    ".docx": (b"PK\x03\x04",),
    ".xlsx": (b"PK\x03\x04",),
    ".pptx": (b"PK\x03\x04",),
    ".zip": (b"PK\x03\x04",),
    ".rar": (b"Rar!",),
    ".7z": (b"7z\xbc\xaf\x27\x1c",),
}

_ILLEGAL_NAME_RE = re.compile(r"[\\/\r\n\t\x00]")


# ──────────────────────────────── 时间 / 文本工具 ────────────────────────────────

def now_cst() -> datetime:
    """服务端当前时间（Asia/Shanghai，naive，直接写 DATETIME）。"""
    return datetime.now(APP_ZONE).replace(tzinfo=None)


def display_name(user: Optional[User]) -> str:
    if user is None:
        return ""
    return (
        (getattr(user, "real_name", None) or "").strip()
        or (getattr(user, "nickname", None) or "").strip()
        or (getattr(user, "phone", None) or "").strip()
    )


def is_admin(user: Optional[User]) -> bool:
    """管理端身份判定（2026-12-05 H1 修复）。

    WHY 不再看 ``user_type``：Dash 侧 ``sys_user.user_type`` 默认 ``'0'``
    语义是「系统用户」，库中 1875 个有效用户**没有一个是** ``'00'``，
    旧判定 ``user_type != '00'`` 因此对所有人成立 —— 收集管理 admin 接口
    与附件跨用户读取实际上完全敞开。现改为按 ``sys_user_role`` 的
    ``role_key`` 白名单判定（见 ``app/core/user_roles.py``）。
    """
    return is_admin_user(user)


def ensure_admin(user: User) -> None:
    if not is_admin(user):
        raise _http_error(403, "无管理权限", "ADMIN_PERMISSION_DENIED")


def normalize_module(module: str) -> str:
    module = (module or "").strip().lower()
    if module not in MODULE_CONFIG:
        raise _http_error(422, "module 只能为 ljsj 或 qzsj", "INVALID_MODULE")
    return module


class CollectionAPIError(HTTPException):
    """带稳定 error_code 的业务异常，由 main.py 统一渲染为
    {"detail": "...", "error_code": "..."}。
    """

    def __init__(self, status_code: int, detail: str, error_code: str):
        super().__init__(status_code=status_code, detail=detail)
        self.error_code = error_code


def _http_error(status_code: int, message: str, error_code: str) -> CollectionAPIError:
    return CollectionAPIError(status_code, message, error_code)


def parse_datetime_filter(value: Optional[str], *, end_of_day: bool = False) -> Optional[datetime]:
    """解析 start_at / end_at：支持 YYYY-MM-DD、YYYY-MM-DD HH:mm[:ss]、ISO8601。"""
    if value is None:
        return None
    raw = str(value).strip()
    if not raw:
        return None

    parsed: Optional[datetime] = None
    has_seconds = False
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            parsed = datetime.strptime(raw, fmt)
            has_seconds = fmt.endswith("%S")
            break
        except ValueError:
            continue

    if parsed is None:
        try:
            parsed = datetime.strptime(raw, "%Y-%m-%d")
        except ValueError:
            parsed = None

    if parsed is None:
        try:
            parsed = datetime.fromisoformat(raw)
            if parsed.tzinfo is not None:
                parsed = parsed.astimezone(APP_ZONE).replace(tzinfo=None)
            has_seconds = True
        except ValueError:
            parsed = None

    if parsed is None:
        raise _http_error(422, f"时间格式不合法: {raw}", "INVALID_DATETIME")

    # end_at 含边界：日期 → 当日 23:59:59；精确到分钟 → 该分钟第 59 秒
    if end_of_day:
        if parsed.hour == 0 and parsed.minute == 0 and parsed.second == 0 and not has_seconds and len(raw) <= 10:
            parsed = parsed.replace(hour=23, minute=59, second=59)
        elif not has_seconds:
            parsed = parsed.replace(second=59)
    return parsed


# ──────────────────────────────── 应用权限 ────────────────────────────────

def ensure_app_permission(module: str, user: Optional[User]) -> None:
    """校验用户对 ljsj/qzsj 应用的访问授权。

    - sys_app 未注册：拒绝（不默认放行）
    - sys_app_permission 无记录或 status != '0'：拒绝
    """
    module = normalize_module(module)
    if user is None or getattr(user, "id", None) is None:
        raise _http_error(401, "未登录", "NOT_AUTHENTICATED")

    cfg = MODULE_CONFIG[module]
    app_id_primary = cfg["app_ids"][0]
    app_id_legacy = cfg["app_ids"][1]

    shared_db = SharedSessionLocal()
    try:
        app_row = shared_db.execute(
            text(
                """
                SELECT app_id
                FROM sys_app
                WHERE app_id IN (:app_primary, :app_legacy)
                   OR tap_action = :page_path
                ORDER BY (app_id = :app_primary) DESC
                LIMIT 1
                """
            ),
            {
                "app_primary": app_id_primary,
                "app_legacy": app_id_legacy,
                "page_path": cfg["path"],
            },
        ).first()
        if not app_row:
            logger.warning(
                "sc_collection_app_not_registered module=%s user_id=%s",
                module, user.id,
            )
            raise _http_error(403, "应用未注册，请联系管理员", "APP_NOT_REGISTERED")

        resolved_app_id = app_row[0]
        perm_row = shared_db.execute(
            text(
                "SELECT status FROM sys_app_permission "
                "WHERE user_id = :user_id AND app_id = :app_id LIMIT 1"
            ),
            {"user_id": user.id, "app_id": resolved_app_id},
        ).first()
        if not perm_row or (perm_row[0] or "") != "0":
            logger.warning(
                "sc_collection_permission_denied module=%s user_id=%s app_id=%s",
                module, user.id, resolved_app_id,
            )
            raise _http_error(
                403,
                f"无{MODULE_CONFIG[module]['name']}访问权限",
                "APP_PERMISSION_DENIED",
            )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("sc_collection_permission_check_failed module=%s: %s", module, exc)
        raise _http_error(403, "应用权限校验失败", "APP_PERMISSION_DENIED")
    finally:
        shared_db.close()


# ──────────────────────────────── 所属部门 ────────────────────────────────

def resolve_branch_name(phone: Optional[str]) -> Optional[str]:
    """按提交人手机号反查所属部门全路径（4 级部门树）。

    返回 ``sys_dept.dept_full_name``，形如
    ``遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心``。
    查询失败或查不到时返回 ``None``，不阻断业务流程。
    """
    phone = (phone or "").strip()
    if not phone:
        return None
    shared_db = SharedSessionLocal()
    try:
        row = shared_db.execute(
            text(
                """
                SELECT d.dept_full_name
                FROM sys_user u
                JOIN sys_dept d ON u.dept_id = d.dept_id AND d.del_flag = '0'
                WHERE u.phonenumber = :phone AND u.del_flag = '0'
                LIMIT 1
                """
            ),
            {"phone": phone},
        ).first()
        return row[0] if row else None
    except Exception as exc:  # noqa: BLE001 - 反查失败不阻断创建
        logger.warning("sc_collection_resolve_branch_name_failed phone=%s: %s", phone, exc)
        return None
    finally:
        shared_db.close()


# ──────────────────────────────── 工单编号 ────────────────────────────────

# 撞号时更换尾号的最大重试次数（每秒 100 个可用尾号，50 次足够）
RECEIPT_RETRY_ATTEMPTS = 50


def build_receipt_no(module: str, at: Optional[datetime] = None) -> str:
    """生成候选工单编号：``{prefix}YYYYMMDDHHmmssNN``。

    - ``prefix``：蓝军 ``sc_lgsj_``、取证 ``sc_qzsj_``
    - 时间：服务端当前北京时间（Asia/Shanghai），24 小时制，精确到秒
    - ``NN``：``00``–``99`` 两位随机数字

    示例：``sc_lgsj_2026110717432542``
    """
    cfg = MODULE_CONFIG[normalize_module(module)]
    timestamp = (at or now_cst()).strftime("%Y%m%d%H%M%S")
    return f"{cfg['receipt_no_prefix']}{timestamp}{secrets.randbelow(100):02d}"


def next_receipt_no(db: Session, module: str, at: Optional[datetime] = None) -> str:
    """分配工单编号；命中已存在的编号时更换随机尾号重试。

    并发下仍可能撞号，调用方需在 flush 阶段捕获唯一约束冲突后重试，
    见 :func:`insert_record_with_receipt_no`。
    """
    module = normalize_module(module)
    model = _module_model(module)
    for _ in range(RECEIPT_RETRY_ATTEMPTS):
        candidate = build_receipt_no(module, at)
        exists = db.query(model.id).filter(model.receipt_no == candidate).first()
        if exists is None:
            return candidate
    raise _http_error(409, "工单编号分配冲突，请重试", "RECEIPT_CONFLICT")


def is_receipt_no_conflict(exc: IntegrityError) -> bool:
    """判断唯一约束冲突是否由 ``receipt_no`` 引起。"""
    message = str(getattr(exc, "orig", exc)).lower()
    return "receipt_no" in message


def insert_record_with_receipt_no(
    db: Session,
    module: str,
    model_cls,
    values: dict,
    *,
    attempts: int = RECEIPT_RETRY_ATTEMPTS,
):
    """在当前事务内插入记录并分配唯一工单编号，撞号时换尾号重试。

    每次尝试使用独立 savepoint，仅回滚本次插入，不影响已完成的附件校验。
    返回 ``(record, receipt_no)``；调用方负责附件绑定与 commit。
    """
    module = normalize_module(module)
    last_error: Optional[IntegrityError] = None
    for _ in range(attempts):
        receipt_no = next_receipt_no(db, module)
        record = model_cls(receipt_no=receipt_no, **values)
        savepoint = db.begin_nested()
        try:
            db.add(record)
            db.flush()
            savepoint.commit()
            return record, receipt_no
        except IntegrityError as exc:
            savepoint.rollback()
            if not is_receipt_no_conflict(exc):
                raise
            last_error = exc
    raise _http_error(
        409, "工单编号分配冲突，请重试", "RECEIPT_CONFLICT"
    ) from last_error


# ──────────────────────────────── 幂等 ────────────────────────────────

def compute_request_hash(payload: object) -> str:
    serialized = json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def begin_idempotent_request(
    db: Session,
    user: User,
    module: str,
    idempotency_key: Optional[str],
    payload: object,
) -> tuple[Optional[ScCollectionIdempotency], bool]:
    """开始一次幂等请求。

    ``X-Idempotency-Key`` 为可选项：
    - 未提供：不登记幂等，按普通请求处理，返回 ``(None, False)``
    - 首次请求：登记并返回 ``(row, False)``
    - 同 key 同正文：返回已存在记录 ``(row, True)``
    - 同 key 不同正文：409
    """
    module = normalize_module(module)
    key = (idempotency_key or "").strip()
    if not key:
        return None, False
    if len(key) > IDEMPOTENCY_KEY_MAX_LENGTH:
        raise _http_error(422, "X-Idempotency-Key 过长", "IDEMPOTENCY_KEY_INVALID")

    request_hash = compute_request_hash(payload)

    existing = (
        db.query(ScCollectionIdempotency)
        .filter(
            ScCollectionIdempotency.user_id == user.id,
            ScCollectionIdempotency.module == module,
            ScCollectionIdempotency.idem_key == key,
        )
        .first()
    )
    if existing is not None:
        if existing.request_hash != request_hash:
            raise _http_error(
                409, "相同幂等键的请求正文不一致", "IDEMPOTENCY_PAYLOAD_MISMATCH"
            )
        return existing, True

    row = ScCollectionIdempotency(
        user_id=user.id,
        module=module,
        idem_key=key,
        request_hash=request_hash,
    )
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        # 并发同 key：回滚本次未提交的登记，重新读取已存在的记录
        db.rollback()
        existing = (
            db.query(ScCollectionIdempotency)
            .filter(
                ScCollectionIdempotency.user_id == user.id,
                ScCollectionIdempotency.module == module,
                ScCollectionIdempotency.idem_key == key,
            )
            .first()
        )
        if existing is None:
            raise _http_error(409, "重复请求正在处理，请稍后重试", "IDEMPOTENCY_IN_PROGRESS")
        if existing.request_hash != request_hash:
            raise _http_error(
                409, "相同幂等键的请求正文不一致", "IDEMPOTENCY_PAYLOAD_MISMATCH"
            )
        return existing, True

    return row, False


# ──────────────────────────────── 附件：类型与大小 ────────────────────────────────

def _clean_file_name(name: Optional[str], fallback: str) -> str:
    candidate = os.path.basename((name or "").strip() or fallback)
    candidate = _ILLEGAL_NAME_RE.sub("", candidate).strip()
    return (candidate or "未命名文件")[:200]


def _resolve_kind(content_type: Optional[str], filename: str) -> tuple[str, str, str]:
    """返回 (类型, 规范化 MIME, 扩展名)。优先按 MIME，其次按扩展名。"""
    mime = (content_type or "").split(";")[0].strip().lower()
    ext = os.path.splitext(filename or "")[1].lower()

    if mime in IMAGE_MIME_EXT:
        return "image", mime, IMAGE_MIME_EXT[mime]
    if mime in VIDEO_MIME_EXT:
        return "video", mime, VIDEO_MIME_EXT[mime]
    if mime in DOCUMENT_MIME_EXT:
        return "document", mime, DOCUMENT_MIME_EXT[mime]

    if ext in EXT_KIND:
        kind, normalized_mime = EXT_KIND[ext]
        return kind, normalized_mime, ext

    raise _http_error(415, "不支持的文件格式", "UNSUPPORTED_FILE_TYPE")


def _max_size_for_kind(kind: str) -> int:
    if kind == "image":
        return MAX_IMAGE_BYTES
    if kind == "video":
        return MAX_VIDEO_BYTES
    return MAX_DOCUMENT_BYTES


def _verify_magic(abs_path: str, kind: str, ext: str) -> None:
    """按文件头校验真实类型，防止扩展名/MIME 伪造。"""
    try:
        with open(abs_path, "rb") as handle:
            head = handle.read(32)
    except OSError:
        raise _http_error(500, "文件保存失败", "FILE_SAVE_FAILED")

    if kind == "image":
        is_webp = head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] == b"WEBP"
        if not is_webp and not any(head.startswith(sig) for sig in _IMAGE_MAGIC):
            raise _http_error(415, "文件内容不是有效图片", "FILE_TYPE_MISMATCH")
    elif kind == "video":
        is_webm = head.startswith(b"\x1aE\xdf\xa3")
        is_mp4_family = len(head) >= 12 and head[4:8] == b"ftyp"
        is_riff = head[:4] == b"RIFF" and len(head) >= 12 and head[8:12] in (b"AVI ", b"WEBP")
        if not (is_webm or is_mp4_family or is_riff):
            raise _http_error(415, "文件内容不是有效视频", "FILE_TYPE_MISMATCH")
    else:
        signatures = _DOCUMENT_MAGIC.get(ext)
        if signatures and not any(head.startswith(sig) for sig in signatures):
            raise _http_error(415, "文件内容与扩展名不匹配", "FILE_TYPE_MISMATCH")


# ──────────────────────────────── 附件：上传 ────────────────────────────────

async def save_uploaded_file(
    db: Session,
    user: User,
    upload: UploadFile,
    *,
    category: str,
    name: Optional[str] = None,
    evidence_type: Optional[str] = None,
) -> dict:
    """保存上传文件并登记附件索引，返回上传响应字典。"""
    category = (category or "").strip().lower()
    module = CATEGORY_TO_MODULE.get(category)
    if module is None:
        raise _http_error(422, "category 只能为 intel 或 evidence", "INVALID_CATEGORY")

    ensure_app_permission(module, user)

    if category == "evidence":
        if evidence_type not in ("propaganda", "handling", "violation"):
            raise _http_error(
                422, "取证上传必须提供 evidence_type", "INVALID_EVIDENCE_TYPE"
            )

    original_name = _clean_file_name(name or upload.filename, upload.filename or "文件")
    kind, mime, ext = _resolve_kind(upload.content_type, original_name)

    if category == "intel" and kind == "video":
        raise _http_error(415, "蓝军收集不允许上传视频", "VIDEO_NOT_ALLOWED")
    if category == "evidence" and kind == "document":
        raise _http_error(415, "取证收集不允许上传普通文档", "DOCUMENT_NOT_ALLOWED")
    if category == "evidence" and evidence_type == "propaganda" and kind == "video":
        raise _http_error(415, "宣传取证仅允许图片", "VIDEO_NOT_ALLOWED")

    max_size = _max_size_for_kind(kind)
    created_at = now_cst()
    file_id = uuid.uuid4().hex

    # 蓝军 → xcx_data/sc/ljsj/{img|file}/，取证 → xcx_data/sc/qzsj/{img|video}/
    abs_dir = upload_dir_for(module, kind)
    filename = f"{file_id}{ext}"
    # 数据库只保存相对路径（模块/类型目录 + 文件名），不含 UPLOAD_ROOT
    storage_key = f"{MODULE_UPLOAD_DIRS[module]}/{KIND_UPLOAD_DIRS[kind]}/{filename}"
    abs_path = os.path.join(abs_dir, filename)
    size = 0
    try:
        with open(abs_path, "wb") as handle:
            while True:
                chunk = await upload.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > max_size:
                    raise _http_error(
                        413,
                        f"文件超过大小限制（上限 {max_size // MiB} MiB）",
                        "FILE_TOO_LARGE",
                    )
                handle.write(chunk)
        if size == 0:
            raise _http_error(422, "文件为空", "EMPTY_FILE")
        _verify_magic(abs_path, kind, ext)
    except Exception:
        try:
            if os.path.isfile(abs_path):
                os.remove(abs_path)
        except OSError:
            logger.warning("sc_collection_cleanup_failed path=%s", abs_path)
        raise

    if kind == "video":
        # WHY 异步转码：取证视频可能几十 MB，同步转码会拖住上传响应；后台线程
        # 按文件锁串行处理，编码不合规时会被强制转成 H.264（否则前端一旋转就
        # 黑屏，原因见 video_compress 模块 docstring）。
        try:
            from app.services.sc.sc_qjgl.video_compress import schedule_compress

            schedule_compress(abs_dir)
        except Exception as exc:  # noqa: BLE001 - 转码调度失败不影响上传
            logger.warning(
                "sc_collection_schedule_compress_failed path=%s: %s", abs_path, exc
            )

    row = ScCollectionFile(
        file_id=file_id,
        name=original_name,
        size=size,
        file_type=kind,
        mime_type=mime,
        category=category,
        storage_key=storage_key,
        uploaded_by=user.id,
        status=FILE_STATUS_UNBOUND,
        created_at=created_at,
        expires_at=created_at + timedelta(hours=UNBOUND_EXPIRE_HOURS),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return file_meta_payload(row)


# ──────────────────────────────── 附件：元信息 / 签名 ────────────────────────────────

def _signature(file_id: str, expires_at: int) -> str:
    message = f"{file_id}:{expires_at}".encode("utf-8")
    return hmac.new(SECRET_KEY.encode("utf-8"), message, hashlib.sha256).hexdigest()


def build_preview_url(file_id: str, ttl: Optional[int] = None) -> tuple[str, datetime]:
    """生成短期签名预览链接，返回 (url, expires_at)。"""
    ttl = PREVIEW_URL_TTL_SECONDS if ttl is None else ttl
    expires_ts = int(time.time()) + max(int(ttl), 1)
    sig = _signature(file_id, expires_ts)
    path = f"{CONTENT_ROUTE_PREFIX}/{file_id}/content?exp={expires_ts}&sig={sig}"
    base = (os.getenv("SC_COLLECTION_PUBLIC_API_BASE") or "").rstrip("/")
    url = f"{base}{path}" if base else path
    return url, datetime.fromtimestamp(expires_ts, APP_ZONE).replace(tzinfo=None)


def verify_file_signature(file_id: str, expires_at: Optional[str], sig: Optional[str]) -> bool:
    if not expires_at or not sig:
        return False
    try:
        expires_ts = int(expires_at)
    except (TypeError, ValueError):
        return False
    if expires_ts < int(time.time()):
        return False
    return hmac.compare_digest(_signature(file_id, expires_ts), str(sig))


def content_url(file_id: str) -> str:
    return f"{CONTENT_ROUTE_PREFIX}/{file_id}/content"


def file_meta_payload(row: ScCollectionFile) -> dict:
    preview_url, expires_at = build_preview_url(row.file_id)
    return {
        "file_id": row.file_id,
        "name": row.name,
        "size": row.size,
        "type": row.file_type,
        "category": row.category,
        "uploaded_at": row.created_at,
        "url": content_url(row.file_id),
        "preview_url": preview_url,
        "expires_at": expires_at,
    }


def get_file_row(db: Session, file_id: str, *, for_update: bool = False) -> ScCollectionFile:
    query = db.query(ScCollectionFile).filter(
        ScCollectionFile.file_id == file_id,
        ScCollectionFile.deleted_at.is_(None),
    )
    if for_update:
        query = query.with_for_update()
    row = query.first()
    if row is None:
        raise _http_error(404, "附件不存在", "FILE_NOT_FOUND")
    return row


def get_bound_record(db: Session, module: str, record_id: int):
    model = ScLjsj if module == MODULE_LJSJ else ScQzsj
    return (
        db.query(model)
        .filter(model.id == record_id, model.deleted_at.is_(None))
        .first()
    )


# ──────────────────────────────── 附件：绑定表适配 ────────────────────────────────
# 取证收集（qzsj）使用专用关联表 sc_qzsj_attachment（evidence_id + file_id），
# 蓝军收集（ljsj）沿用公共表 sc_collection_file_bind（module + record_id）。
# 以下 helper 把两种绑定表的差异收敛到一处，其余业务代码保持与模块无关。

def _bind_model(module: str):
    if normalize_module(module) == MODULE_QZSJ:
        return ScQzsjAttachment
    return ScCollectionFileBind


def _bind_record_column(module: str):
    """返回绑定表中指向业务记录主键的列。"""
    if normalize_module(module) == MODULE_QZSJ:
        return ScQzsjAttachment.evidence_id
    return ScCollectionFileBind.record_id


def _bind_record_id(bind) -> int:
    """从绑定行中取出业务记录主键。"""
    value = bind.evidence_id if isinstance(bind, ScQzsjAttachment) else bind.record_id
    return int(value)


def _bind_module(bind) -> str:
    """从绑定行中取出业务模块。"""
    return MODULE_QZSJ if isinstance(bind, ScQzsjAttachment) else bind.module


def _bound_file_id_map(db: Session, file_ids: Iterable[str]) -> dict:
    """跨两张绑定表查询 file_id → 绑定行，用于全局唯一性判断。"""
    ids = [str(fid) for fid in file_ids if fid]
    if not ids:
        return {}
    result: dict = {}
    for row in (
        db.query(ScCollectionFileBind)
        .filter(ScCollectionFileBind.file_id.in_(ids))
        .all()
    ):
        result[row.file_id] = row
    for row in (
        db.query(ScQzsjAttachment)
        .filter(ScQzsjAttachment.file_id.in_(ids))
        .all()
    ):
        result.setdefault(row.file_id, row)
    return result


def _bound_file_ids(db: Session, module: str, record_ids: Iterable[int]) -> list[str]:
    """查询指定记录已绑定的 file_id 列表。"""
    ids = sorted({int(rid) for rid in record_ids if rid is not None})
    if not ids:
        return []
    model = _bind_model(module)
    record_col = _bind_record_column(module)
    return [
        item[0]
        for item in db.query(model.file_id).filter(record_col.in_(ids)).all()
    ]


def can_read_file(db: Session, user: Optional[User], row: ScCollectionFile) -> bool:
    if row.deleted_at is not None:
        return False
    if user is not None and (is_admin(user) or row.uploaded_by == user.id):
        return True
    if user is None:
        return False

    bind = _bound_file_id_map(db, [row.file_id]).get(row.file_id)
    if bind is None:
        return False
    record = get_bound_record(db, _bind_module(bind), _bind_record_id(bind))
    return record is not None and record.created_by == user.id


def get_authorized_file(db: Session, user: Optional[User], file_id: str) -> ScCollectionFile:
    row = get_file_row(db, file_id)
    if not can_read_file(db, user, row):
        raise _http_error(404, "附件不存在", "FILE_NOT_FOUND")
    return row


def file_abs_path(row: ScCollectionFile) -> str:
    return os.path.join(UPLOAD_ROOT, row.storage_key.replace("/", os.sep))


def delete_unbound_file(db: Session, user: User, file_id: str) -> dict:
    """仅上传者可删除本人未绑定附件；已绑定附件拒绝直接删除。"""
    row = get_file_row(db, file_id, for_update=True)
    if row.uploaded_by != user.id:
        raise _http_error(403, "无权删除他人附件", "FILE_ACCESS_DENIED")

    bind = _bound_file_id_map(db, [file_id]).get(file_id)
    if bind is not None or row.status == FILE_STATUS_BOUND:
        raise _http_error(422, "附件已绑定记录，不能直接删除", "FILE_ALREADY_BOUND")

    row.status = FILE_STATUS_DELETED
    row.deleted_at = now_cst()
    db.commit()

    # 物理文件在提交事务后删除；失败不影响业务状态
    try:
        abs_path = file_abs_path(row)
        if os.path.isfile(abs_path):
            os.remove(abs_path)
    except OSError:
        logger.warning("sc_collection_file_remove_failed file_id=%s", file_id)
    return {"id": row.id, "deleted": True}


def cleanup_expired_unbound_files(db: Session, *, limit: int = 500) -> int:
    """清理超过有效期仍未绑定的附件；返回处理数量。"""
    now = now_cst()
    rows = (
        db.query(ScCollectionFile)
        .filter(
            ScCollectionFile.status == FILE_STATUS_UNBOUND,
            ScCollectionFile.deleted_at.is_(None),
            ScCollectionFile.expires_at.is_not(None),
            ScCollectionFile.expires_at < now,
        )
        .order_by(ScCollectionFile.id.asc())
        .limit(limit)
        .all()
    )
    if not rows:
        return 0

    file_ids = [row.file_id for row in rows]
    bound_ids = set(_bound_file_id_map(db, file_ids).keys())

    removed = 0
    for row in rows:
        if row.file_id in bound_ids:
            continue
        row.status = FILE_STATUS_DELETED
        row.deleted_at = now
        removed += 1
        try:
            abs_path = file_abs_path(row)
            if os.path.isfile(abs_path):
                os.remove(abs_path)
        except OSError:
            logger.warning("sc_collection_expired_remove_failed file_id=%s", row.file_id)
    db.commit()
    return removed


# ──────────────────────────────── 附件：提交时校验与绑定 ────────────────────────────────

def load_and_validate_attachments(
    db: Session,
    user: User,
    module: str,
    refs: Iterable,
    *,
    evidence_type: Optional[str] = None,
) -> list[ScCollectionFile]:
    """校验提交的附件引用，返回已加锁的附件行（尚未绑定）。"""
    module = normalize_module(module)
    file_ids = [getattr(ref, "file_id", None) or (ref.get("file_id") if isinstance(ref, dict) else None) for ref in refs]
    file_ids = [item for item in file_ids if item]

    if len(file_ids) != len(set(file_ids)):
        raise _http_error(422, "附件 file_id 不能重复", "DUPLICATED_FILE_ID")

    if module == MODULE_LJSJ and not file_ids:
        return []

    rows = []
    if file_ids:
        rows = (
            db.query(ScCollectionFile)
            .filter(
                ScCollectionFile.file_id.in_(file_ids),
                ScCollectionFile.deleted_at.is_(None),
            )
            .with_for_update()
            .all()
        )
    by_id = {row.file_id: row for row in rows}

    for file_id in file_ids:
        if file_id not in by_id:
            raise _http_error(422, f"附件不存在或已删除: {file_id}", "FILE_NOT_FOUND")

    if file_ids:
        if _bound_file_id_map(db, file_ids):
            raise _http_error(
                422, "附件已绑定其他记录，不能重复使用", "FILE_ALREADY_BOUND"
            )

    expected_category = MODULE_TO_CATEGORY[module]
    for row in rows:
        if row.uploaded_by != user.id:
            raise _http_error(422, "只能使用本人上传的附件", "FILE_NOT_OWNED")
        if row.category != expected_category:
            raise _http_error(422, "附件业务分类与当前模块不一致", "FILE_CATEGORY_MISMATCH")
        if row.status != FILE_STATUS_UNBOUND:
            raise _http_error(422, "附件状态不可用", "FILE_STATUS_INVALID")
        _verify_stored_file(row)

    _check_attachment_limits(module, evidence_type, rows)
    return rows


def _verify_stored_file(row: ScCollectionFile) -> None:
    """提交时复核磁盘文件存在，且真实文件头与登记类型一致。"""
    abs_path = file_abs_path(row)
    if not os.path.isfile(abs_path):
        raise _http_error(422, "附件文件不存在，请重新上传", "FILE_MISSING")
    ext = os.path.splitext(row.storage_key or "")[1].lower()
    _verify_magic(abs_path, row.file_type, ext)


def _check_attachment_limits(module: str, evidence_type: Optional[str], rows: list[ScCollectionFile]) -> None:
    images = [row for row in rows if row.file_type == "image"]
    videos = [row for row in rows if row.file_type == "video"]
    documents = [row for row in rows if row.file_type == "document"]

    if module == MODULE_LJSJ:
        if len(rows) > LJSJ_MAX_TOTAL:
            raise _http_error(422, f"附件总数不能超过 {LJSJ_MAX_TOTAL} 个", "TOO_MANY_ATTACHMENTS")
        if len(images) > LJSJ_MAX_IMAGES:
            raise _http_error(422, f"图片不能超过 {LJSJ_MAX_IMAGES} 张", "TOO_MANY_IMAGES")
        if len(documents) > LJSJ_MAX_DOCUMENTS:
            raise _http_error(422, f"普通文件不能超过 {LJSJ_MAX_DOCUMENTS} 个", "TOO_MANY_DOCUMENTS")
        if videos:
            raise _http_error(422, "蓝军收集不允许上传视频", "VIDEO_NOT_ALLOWED")
        for row in rows:
            if row.file_type == "image" and row.size > MAX_IMAGE_BYTES:
                raise _http_error(422, f"图片超过 {MAX_IMAGE_BYTES // MiB} MiB", "FILE_TOO_LARGE")
            if row.file_type == "document" and row.size > MAX_DOCUMENT_BYTES:
                raise _http_error(422, f"文件超过 {MAX_DOCUMENT_BYTES // MiB} MiB", "FILE_TOO_LARGE")
        return

    if not (QZSJ_MIN_TOTAL <= len(rows) <= QZSJ_MAX_TOTAL):
        raise _http_error(
            422,
            f"取证附件数量必须为 {QZSJ_MIN_TOTAL}–{QZSJ_MAX_TOTAL} 个",
            "INVALID_ATTACHMENT_COUNT",
        )
    if evidence_type == "propaganda":
        if len(images) != len(rows) or videos or documents:
            raise _http_error(422, "宣传取证仅允许图片", "INVALID_ATTACHMENT_TYPE")
        for row in rows:
            if row.size > MAX_IMAGE_BYTES:
                raise _http_error(422, f"图片超过 {MAX_IMAGE_BYTES // MiB} MiB", "FILE_TOO_LARGE")
        return

    if documents:
        raise _http_error(422, "办理/违规取证不允许普通文档", "INVALID_ATTACHMENT_TYPE")
    for row in rows:
        if row.file_type == "image" and row.size > MAX_IMAGE_BYTES:
            raise _http_error(422, f"图片超过 {MAX_IMAGE_BYTES // MiB} MiB", "FILE_TOO_LARGE")
        if row.file_type == "video" and row.size > MAX_VIDEO_BYTES:
            raise _http_error(422, f"视频超过 {MAX_VIDEO_BYTES // MiB} MiB", "FILE_TOO_LARGE")
        if row.file_type not in ("image", "video"):
            raise _http_error(422, "办理/违规取证仅允许图片或视频", "INVALID_ATTACHMENT_TYPE")


def bind_attachments(db: Session, module: str, record_id: int, files: list[ScCollectionFile]) -> None:
    """按模块写入对应绑定表；同一事务内与主记录一起提交。"""
    module = normalize_module(module)
    now = now_cst()
    for row in files:
        if module == MODULE_QZSJ:
            db.add(
                ScQzsjAttachment(
                    evidence_id=record_id,
                    file_id=row.file_id,
                    created_at=now,
                )
            )
        else:
            db.add(
                ScCollectionFileBind(
                    file_id=row.file_id,
                    module=module,
                    record_id=record_id,
                    created_at=now,
                )
            )
        row.status = FILE_STATUS_BOUND
        row.expires_at = None
    db.flush()


def attachment_counts(db: Session, module: str, record_ids: list[int]) -> dict[int, int]:
    if not record_ids:
        return {}
    model = _bind_model(module)
    record_col = _bind_record_column(module)
    rows = (
        db.query(record_col, func.count(model.id))
        .filter(record_col.in_(record_ids))
        .group_by(record_col)
        .all()
    )
    return {int(record_id): int(count) for record_id, count in rows}


def build_attachment_list(db: Session, module: str, record_ids: list[int]) -> dict[int, list[dict]]:
    if not record_ids:
        return {}
    model = _bind_model(module)
    record_col = _bind_record_column(module)
    binds = (
        db.query(model)
        .filter(record_col.in_(record_ids))
        .order_by(model.id.asc())
        .all()
    )
    if not binds:
        return {}

    file_ids = [bind.file_id for bind in binds]
    files = {
        row.file_id: row
        for row in db.query(ScCollectionFile)
        .filter(
            ScCollectionFile.file_id.in_(file_ids),
            ScCollectionFile.deleted_at.is_(None),
        )
        .all()
    }

    grouped: dict[int, list[dict]] = {}
    for bind in binds:
        row = files.get(bind.file_id)
        if row is None:
            continue
        grouped.setdefault(_bind_record_id(bind), []).append(
            {
                "file_id": row.file_id,
                "name": row.name,
                "size": row.size,
                "type": row.file_type,
                "category": row.category,
                "url": content_url(row.file_id),
                "uploaded_at": row.created_at,
            }
        )
    return grouped


def build_record_attachment_paths(
    db: Session, module: str, record_id: int
) -> list[dict]:
    """按绑定顺序生成记录的附件描述列表。

    字段与地址格式与管理端 Dash 的
    ``ScCollectionService.build_record_attachment_paths`` 完全一致
    （file_id/name/path/file_type/mime_type/size/category），
    确保两端写入 attachment_paths 的内容可互相覆盖而不产生差异。
    """
    binds = (
        db.query(_bind_model(module))
        .filter(_bind_record_column(module) == record_id)
        .order_by(_bind_model(module).id.asc())
        .all()
    )
    if not binds:
        return []

    file_ids = [bind.file_id for bind in binds]
    files = {
        row.file_id: row
        for row in db.query(ScCollectionFile)
        .filter(
            ScCollectionFile.file_id.in_(file_ids),
            ScCollectionFile.deleted_at.is_(None),
        )
        .all()
    }

    result: list[dict] = []
    for bind in binds:
        row = files.get(bind.file_id)
        if row is None:
            continue
        result.append(
            {
                "file_id": row.file_id,
                "name": row.name or row.file_id,
                "path": f"{MANAGE_PREVIEW_PATH_PREFIX}/{row.file_id}",
                "file_type": row.file_type or "document",
                "mime_type": row.mime_type,
                "size": int(row.size or 0),
                "category": row.category,
            }
        )
    return result


def sync_record_attachment_paths(
    db: Session, module: str, record_id: int
) -> None:
    """把记录已绑定附件的描述列表回写到业务表 attachment_paths 字段。

    必须在附件绑定之后、同一事务提交之前调用，保证 attachment_paths
    与绑定表（取证 sc_qzsj_attachment / 蓝军 sc_collection_file_bind）一致。
    无附件时写回 NULL。
    """
    paths = build_record_attachment_paths(db, module, record_id)
    value = json.dumps(paths, ensure_ascii=False) if paths else None
    model = _module_model(module)
    record = db.query(model).filter(model.id == record_id).first()
    if record is None:
        return
    record.attachment_paths = value
    db.flush()


# ──────────────────────────────── 管理端 ────────────────────────────────

def _module_model(module: str):
    module = normalize_module(module)
    return ScLjsj if module == MODULE_LJSJ else ScQzsj


def detach_record_files(db: Session, module: str, record_ids: Iterable[int]) -> list[str]:
    """记录软删除时回收其绑定附件（与软删除同一事务）。

    - 附件状态置 ``deleted`` 并写 ``deleted_at``
    - 删除 ``sc_collection_file_bind`` 绑定行
    - 返回待物理删除的绝对路径，由调用方在 commit **之后** 删除

    先改库后删文件：即使物理删除失败，附件已在库中不可访问，不会出现
    "文件还在但记录已删"的孤儿文件被反复引用。
    """
    module = normalize_module(module)
    ids = sorted({int(rid) for rid in record_ids if rid is not None})
    if not ids:
        return []

    file_ids = _bound_file_ids(db, module, ids)
    if not file_ids:
        return []

    rows = (
        db.query(ScCollectionFile)
        .filter(
            ScCollectionFile.file_id.in_(file_ids),
            ScCollectionFile.deleted_at.is_(None),
        )
        .all()
    )

    now = now_cst()
    paths: list[str] = []
    for row in rows:
        row.status = FILE_STATUS_DELETED
        row.deleted_at = now
        paths.append(file_abs_path(row))

    record_col = _bind_record_column(module)
    db.query(_bind_model(module)).filter(
        record_col.in_(ids),
        _bind_model(module).file_id.in_(file_ids),
    ).delete(synchronize_session="fetch")
    return paths


def purge_record_files(paths: Iterable[str]) -> int:
    """事务提交后删除物理文件；单个文件失败只记日志，不影响业务结果。"""
    removed = 0
    for path in paths or []:
        try:
            if os.path.isfile(path):
                os.remove(path)
                removed += 1
        except OSError:
            logger.warning("sc_collection_record_file_remove_failed path=%s", path)
    return removed


def admin_list_reports(
    db: Session,
    *,
    module: str,
    user: User,
    page: int = 1,
    page_size: int = 20,
    keyword: Optional[str] = None,
    status: Optional[str] = None,
    evidence_type: Optional[str] = None,
    start_at: Optional[str] = None,
    end_at: Optional[str] = None,
) -> dict:
    ensure_admin(user)
    module = normalize_module(module)
    model = _module_model(module)

    page = max(int(page or 1), 1)
    page_size = min(max(int(page_size or 20), 1), 100)

    query = db.query(model).filter(model.deleted_at.is_(None))

    if keyword and keyword.strip():
        like = f"%{keyword.strip()}%"
        if module == MODULE_LJSJ:
            query = query.filter(or_(model.info_name.like(like), model.info_brief.like(like)))
        else:
            query = query.filter(
                or_(
                    model.location.like(like),
                    model.report_problem.like(like),
                    model.evidence_point.like(like),
                    model.report_type.like(like),
                    model.category.like(like),
                )
            )

    if status:
        if status not in VALID_STATUSES:
            raise _http_error(422, "status 只能为 submitted 或 reviewed", "INVALID_STATUS")
        query = query.filter(model.status == status)

    if module == MODULE_QZSJ and evidence_type:
        if evidence_type not in ("propaganda", "handling", "violation"):
            raise _http_error(422, "type 不合法", "INVALID_TYPE")
        query = query.filter(model.type == evidence_type)

    start_dt = parse_datetime_filter(start_at)
    end_dt = parse_datetime_filter(end_at, end_of_day=True)
    if start_dt:
        query = query.filter(model.submitted_at >= start_dt)
    if end_dt:
        query = query.filter(model.submitted_at <= end_dt)

    total = query.count()
    rows = (
        query.order_by(model.submitted_at.desc(), model.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    record_ids = [row.id for row in rows]
    counts = attachment_counts(db, module, record_ids)

    items = []
    for row in rows:
        if module == MODULE_LJSJ:
            summary = row.info_name
            item_type = None
        else:
            summary = row.evidence_point or row.report_problem or row.location or ""
            item_type = row.type
        items.append(
            {
                "id": row.id,
                "module": module,
                "receipt_no": row.receipt_no,
                "status": row.status,
                "type": item_type,
                "submitted_at": row.submitted_at,
                "submitted_by": row.created_by_name,
                "submitted_by_phone": row.created_by_phone,
                "summary": summary,
                "attachment_count": counts.get(row.id, 0),
            }
        )

    return {"total": total, "rows": items, "page": page, "page_size": page_size}


def admin_get_report(db: Session, *, module: str, record_id: int, user: User) -> dict:
    ensure_admin(user)
    module = normalize_module(module)

    # 局部导入避免模块循环依赖
    if module == MODULE_LJSJ:
        from app.services.sc.sc_ljsj.sc_ljsj_service import serialize_record
    else:
        from app.services.sc.sc_qzsj.sc_qzsj_service import serialize_record

    record = get_bound_record(db, module, record_id)
    if record is None:
        raise _http_error(404, "记录不存在", "REPORT_NOT_FOUND")
    return serialize_record(db, record)


def admin_review_report(
    db: Session,
    *,
    module: str,
    record_id: int,
    user: User,
    remark: Optional[str] = None,
) -> dict:
    ensure_admin(user)
    module = normalize_module(module)
    model = _module_model(module)

    record = (
        db.query(model)
        .filter(model.id == record_id, model.deleted_at.is_(None))
        .first()
    )
    if record is None:
        raise _http_error(404, "记录不存在", "REPORT_NOT_FOUND")

    # 重复审查幂等：直接返回当前结果，不产生新的审查时间
    if record.status != STATUS_REVIEWED:
        record.status = STATUS_REVIEWED
        record.reviewed_by = user.id
        record.reviewed_by_name = display_name(user)
        record.reviewed_at = now_cst()
        record.review_remark = (remark or "").strip() or None
        db.commit()
        db.refresh(record)

    return {
        "id": record.id,
        "module": module,
        "status": record.status,
        "reviewed_by_name": record.reviewed_by_name,
        "reviewed_at": record.reviewed_at,
        "review_remark": record.review_remark,
    }


def admin_delete_report(db: Session, *, module: str, record_id: int, user: User) -> dict:
    """物理删除记录，并回收其绑定附件。"""
    ensure_admin(user)
    module = normalize_module(module)
    model = _module_model(module)

    record = (
        db.query(model)
        .filter(model.id == record_id, model.deleted_at.is_(None))
        .first()
    )
    if record is None:
        raise _http_error(404, "记录不存在", "REPORT_NOT_FOUND")

    # 先取出主键（delete 后对象会变为 deleted 状态，再访问属性会报错）
    record_pk = record.id
    # 回收：附件在同一事务内置 deleted 并解绑，commit 后再删物理文件
    file_paths = detach_record_files(db, module, [record_pk])
    db.delete(record)
    db.commit()
    purge_record_files(file_paths)
    return {"id": record_pk, "deleted": True}


async def unbound_file_cleanup_loop() -> None:
    """后台清理超过有效期仍未绑定的附件（默认每小时扫描一次）。"""
    from app.core.database import BizSessionLocal

    while True:
        db = BizSessionLocal()
        try:
            removed = cleanup_expired_unbound_files(db)
            if removed:
                logger.info("sc_collection_unbound_cleanup removed=%s", removed)
        except Exception as exc:  # noqa: BLE001 - 后台任务不能因单次失败退出
            db.rollback()
            logger.warning("sc_collection_unbound_cleanup_failed: %s", exc)
        finally:
            db.close()
        await asyncio.sleep(max(300, UNBOUND_CLEANUP_INTERVAL_SECONDS))
