import os
import json
import hashlib
import logging
import asyncio
import random
import re
import time
from datetime import datetime
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from fastapi_cache import FastAPICache
from fastapi_cache.backends.redis import RedisBackend
from redis import asyncio as aioredis
from urllib.parse import urlparse
from sqlalchemy import text

from .core.database import shared_engine, SharedBase, biz_engine, BizBase, workflow_engine, WorkflowBase
from . import models
from .core.crypto import (
    decrypt_cbc_hmac,
    decrypt_data,
    decrypt_gcm,
    encrypt_cbc_hmac,
    encrypt_data,
    encrypt_gcm,
)
from .core.security import verify_token
from .core.security import get_blacklist_reason as _get_jti_blacklist_reason
from .core.session_key import get_session_key

from .routers import ai, auth, notice, apps, chat, chat_ws, config, yw_bgwh, workflow
from .routers.jk import jk_sjxs, jk_jkyw, jk_zxng
from .routers.sc import (
    sc_ckxs,
    sc_ckxs_ocr,
    sc_qjgl,
    sc_wifi,
    sc_xcbj,
    sc_ljsj,
    sc_qzsj,
    sc_collection,
    task_progress_detail,
)
from .routers.yw import yw_yhzz
from .api import workflow_instance
from .services.websocket_service import ws_service
from .services.message_retention_service import retention_loop
from .services.sc.sc_file_cleanup import file_cleanup_loop
from .services.sc.sc_ckxs.sc_ckxs_service import _start_audit_thread
from .services.sc.sc_qjgl.video_compress import start_compress_worker
from .services.sc.sc_collection.sc_collection_service import (
    CollectionAPIError,
    ensure_upload_dirs,
    unbound_file_cleanup_loop,
)
from .common.logger import setup_logging

MODELS_MODULE = models

# ── 统一日志配置：日志文件统一存放在 backend/logs/ 目录 ──
#     app.log（INFO+ 按天轮转 30 天）| error.log（ERROR+ 90 天）| ocr.log（OCR 诊断 7 天）
setup_logging()
logger = logging.getLogger(__name__)

# ── 启动 OCR 自动审核后台线程 ──
# 放在模块顶层，保证 gunicorn preload 模式下也能启动（不依赖 asyncio event loop）
_start_audit_thread()

# ── 启动弃降现场视频后台压缩线程（ffmpeg 重编码，节省磁盘） ──
# 同为模块顶层启动，preload 模式下运行在 master 进程；
# 多进程场景由 video_compress 内部 flock 保证只有一个进程真正压缩。
start_compress_worker()


def _token_fingerprint(token: str | None) -> str:
    if not token:
        return "-"
    return hashlib.sha256(token.encode("utf-8")).hexdigest()[:12]


# Create tables if they don't exist
SharedBase.metadata.create_all(bind=shared_engine)
BizBase.metadata.create_all(bind=biz_engine)
WorkflowBase.metadata.create_all(bind=workflow_engine)


def _ensure_jk_sjxs_multi_operator_fields() -> None:
    short_work_order_pattern = re.compile(r"^jk_sjgl_\d{16}$")

    def build_work_order_no(create_time, used_numbers: set[str]) -> str:
        if isinstance(create_time, datetime):
            base_time = create_time
        else:
            base_time = datetime.now()
        prefix = base_time.strftime("jk_sjgl_%Y%m%d%H%M%S")
        seq_candidates = list(range(100))
        random.shuffle(seq_candidates)
        for seq in seq_candidates:
            candidate = f"{prefix}{seq:02d}"
            if candidate not in used_numbers:
                used_numbers.add(candidate)
                return candidate
        raise ValueError(f"工单号前缀 {prefix} 已用尽")

    try:
        engine_url = str(biz_engine.url)
        if not engine_url.startswith("mysql"):
            return

        with biz_engine.begin() as conn:
            table_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'jk_sjxs'
                    """
                )
            ).scalar()
            if int(table_exists or 0) == 0:
                return

            column_rows = conn.execute(
                text(
                    """
                    SELECT COLUMN_NAME, DATA_TYPE
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'jk_sjxs'
                      AND COLUMN_NAME IN (
                        'current_own_business',
                        'current_business_requirements',
                        'current_other_business',
                        'is_closed_loop',
                        'product_type_number',
                        'work_order_no',
                        'dept_l1',
                        'dept_l2',
                        'dept_l3',
                        'dept_l4'
                      )
                    """
                )
            ).all()
            column_types = {str(row[0]): str(row[1]).lower() for row in column_rows}
            text_like_types = {"text", "mediumtext", "longtext"}

            if "current_business_requirements" not in column_types:
                if "current_own_business" in column_types:
                    conn.execute(
                        text(
                            "ALTER TABLE jk_sjxs CHANGE COLUMN current_own_business current_business_requirements TEXT NULL COMMENT '当前业务需求'"
                        )
                    )
                    column_types["current_business_requirements"] = "text"
                    column_types.pop("current_own_business", None)
                else:
                    conn.execute(
                        text(
                            "ALTER TABLE jk_sjxs ADD COLUMN current_business_requirements TEXT NULL COMMENT '当前业务需求' AFTER group_member_count"
                        )
                    )
                    column_types["current_business_requirements"] = "text"

            if column_types.get("current_business_requirements") not in text_like_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs MODIFY COLUMN current_business_requirements TEXT NULL COMMENT '当前业务需求'"
                    )
                )

            if column_types.get("current_other_business") not in text_like_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs MODIFY COLUMN current_other_business TEXT NULL COMMENT '异网运营商子表ID映射(JSON)'"
                    )
                )

            if "product_type_number" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN product_type_number VARCHAR(255) NULL COMMENT '产品类型/产品号' AFTER belong_type"
                    )
                )

            if "is_closed_loop" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN is_closed_loop TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否已闭环' AFTER contact_phone"
                    )
                )

            if "work_order_no" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN work_order_no VARCHAR(100) NULL COMMENT '关联工单编号' AFTER user_id"
                    )
                )

            work_order_rows = conn.execute(
                text(
                    """
                    SELECT id, work_order_no, create_time
                    FROM jk_sjxs
                    ORDER BY id ASC
                    """
                )
            ).mappings().all()
            seen_work_order_no: set[str] = set()
            used_numbers_by_prefix: dict[str, set[str]] = {}
            work_order_updates: list[dict[str, object]] = []
            for row in work_order_rows:
                raw_work_order_no = str(row.get("work_order_no") or "").strip()
                create_time = row.get("create_time")
                if isinstance(create_time, datetime):
                    prefix = create_time.strftime("jk_sjgl_%Y%m%d%H%M%S")
                else:
                    prefix = datetime.now().strftime("jk_sjgl_%Y%m%d%H%M%S")
                used_numbers = used_numbers_by_prefix.setdefault(prefix, set())

                is_valid_short_work_order = bool(short_work_order_pattern.fullmatch(raw_work_order_no))
                normalized_work_order_no = raw_work_order_no
                if (
                    not raw_work_order_no
                    or not is_valid_short_work_order
                    or normalized_work_order_no in seen_work_order_no
                ):
                    normalized_work_order_no = build_work_order_no(create_time, used_numbers)
                else:
                    used_numbers.add(normalized_work_order_no)
                seen_work_order_no.add(normalized_work_order_no)
                if raw_work_order_no != normalized_work_order_no:
                    work_order_updates.append(
                        {"id": int(row["id"]), "work_order_no": normalized_work_order_no}
                    )
            if work_order_updates:
                conn.execute(
                    text(
                        """
                        UPDATE jk_sjxs
                        SET work_order_no = :work_order_no
                        WHERE id = :id
                        """
                    ),
                    work_order_updates,
                )

            unique_index_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'jk_sjxs'
                      AND INDEX_NAME = 'uq_jk_sjxs_work_order_no'
                    """
                )
            ).scalar()
            if int(unique_index_exists or 0) == 0:
                conn.execute(text("ALTER TABLE jk_sjxs ADD UNIQUE INDEX uq_jk_sjxs_work_order_no (work_order_no)"))

            if "dept_l1" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN dept_l1 VARCHAR(100) NULL COMMENT '一级部门（遂宁分公司）' AFTER is_closed_loop"
                    )
                )

            if "dept_l2" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN dept_l2 VARCHAR(100) NULL COMMENT '二级部门（区县分公司）' AFTER dept_l1"
                    )
                )

            if "dept_l3" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN dept_l3 VARCHAR(100) NULL COMMENT '三级部门' AFTER dept_l2"
                    )
                )

            if "dept_l4" not in column_types:
                conn.execute(
                    text(
                        "ALTER TABLE jk_sjxs ADD COLUMN dept_l4 VARCHAR(100) NULL COMMENT '四级部门（班组）' AFTER dept_l3"
                    )
                )
    except Exception as e:
        logger.warning(f"ensure jk_sjxs multi operator fields failed: {e}")


_ensure_jk_sjxs_multi_operator_fields()


def _migrate_jk_sjxs_sub_tables() -> None:
    try:
        from .migrate_jk_sjxs_sub_tables import migrate_jk_sjxs_sub_tables
        migrate_jk_sjxs_sub_tables(biz_engine)
    except Exception as e:
        logger.warning(f"jk_sjxs sub-table migration failed: {e}")


_migrate_jk_sjxs_sub_tables()


def _ensure_sc_wifi_tasklist_creator_columns() -> None:
    """确保 sc_wifi_tasklist 存在创建人姓名/联系方式列（旧库补列，新表由 create_all 创建）"""
    try:
        engine_url = str(biz_engine.url)
        if not engine_url.startswith("mysql"):
            return
        with biz_engine.begin() as conn:
            table_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'sc_wifi_tasklist'
                    """
                )
            ).scalar()
            if int(table_exists or 0) == 0:
                return

            column_rows = conn.execute(
                text(
                    """
                    SELECT COLUMN_NAME
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'sc_wifi_tasklist'
                      AND COLUMN_NAME IN ('created_by_name', 'created_by_phone')
                    """
                )
            ).all()
            existing = {str(row[0]) for row in column_rows}
            if "created_by_name" not in existing:
                conn.execute(
                    text("ALTER TABLE sc_wifi_tasklist ADD COLUMN created_by_name VARCHAR(50) NULL COMMENT '创建人姓名'")
                )
            if "created_by_phone" not in existing:
                conn.execute(
                    text("ALTER TABLE sc_wifi_tasklist ADD COLUMN created_by_phone VARCHAR(20) NULL COMMENT '创建人联系方式'")
                )
    except Exception as e:
        logger.warning(f"ensure sc_wifi_tasklist creator columns failed: {e}")


_ensure_sc_wifi_tasklist_creator_columns()


def _ensure_yw_yhzz_table() -> None:
    """确保 yw_yhzz 表存在：若仍有旧 yw_dict 表则执行迁移"""
    try:
        engine_url = str(biz_engine.url)
        if not engine_url.startswith("mysql"):
            return
        with biz_engine.begin() as conn:
            yhzz_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'yw_yhzz'
                    """
                )
            ).scalar()
            if int(yhzz_exists or 0) > 0:
                return

            yw_dict_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'yw_dict'
                    """
                )
            ).scalar()
            if int(yw_dict_exists or 0) > 0:
                conn.execute(text("DELETE FROM yw_dict"))
                conn.execute(text("RENAME TABLE yw_dict TO yw_yhzz"))
                conn.execute(text("ALTER TABLE yw_yhzz COMMENT = '隐患整治追踪表'"))
    except Exception as e:
        logger.warning(f"ensure yw_yhzz table failed: {e}")


_ensure_yw_yhzz_table()


def _ensure_yw_yhzz_need_budget_cost_column() -> None:
    """确保 yw_yhzz 存在 need_budget_cost 列（旧库补列，新表由 create_all 创建）"""
    try:
        engine_url = str(biz_engine.url)
        if not engine_url.startswith("mysql"):
            return
        with biz_engine.begin() as conn:
            table_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.TABLES
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'yw_yhzz'
                    """
                )
            ).scalar()
            if int(table_exists or 0) == 0:
                return

            column_exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'yw_yhzz'
                      AND COLUMN_NAME = 'need_budget_cost'
                    """
                )
            ).scalar()
            if int(column_exists or 0) == 0:
                conn.execute(
                    text(
                        "ALTER TABLE yw_yhzz ADD COLUMN need_budget_cost "
                        "TINYINT(1) NULL COMMENT '是否需要预算成本（0否/1是）' "
                        "AFTER fault_frequency"
                    )
                )
    except Exception as e:
        logger.warning(f"ensure yw_yhzz need_budget_cost column failed: {e}")


_ensure_yw_yhzz_need_budget_cost_column()


def _ensure_sys_user_name_pinyin_column_and_backfill() -> None:
    try:
        engine_url = str(shared_engine.url)
        if not engine_url.startswith("mysql"):
            return

        try:
            from pypinyin import lazy_pinyin
        except Exception:
            lazy_pinyin = None

        def to_pinyin(value: str | None) -> str | None:
            if not value or not lazy_pinyin:
                return None
            normalized = "".join(str(value).split())
            if not normalized:
                return None
            parts = lazy_pinyin(normalized, errors="default")
            result = "".join(parts).strip().upper()
            return result or None

        with shared_engine.begin() as conn:
            exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'sys_user'
                      AND COLUMN_NAME = 'name_pinyin'
                    """
                )
            ).scalar()

            if int(exists or 0) == 0:
                conn.execute(
                    text("ALTER TABLE sys_user ADD COLUMN name_pinyin VARCHAR(100) NULL")
                )

            if not lazy_pinyin:
                return

            while True:
                rows = conn.execute(
                    text(
                        """
                        SELECT user_id, real_name
                        FROM sys_user
                        WHERE del_flag = '0'
                          AND real_name IS NOT NULL
                          AND TRIM(real_name) <> ''
                          AND (name_pinyin IS NULL OR TRIM(name_pinyin) = '')
                        LIMIT 500
                        """
                    )
                ).mappings().all()
                if not rows:
                    break
                for row in rows:
                    user_id = int(row["user_id"])
                    pinyin_value = to_pinyin(row["real_name"])
                    if not pinyin_value:
                        continue
                    conn.execute(
                        text(
                            """
                            UPDATE sys_user
                            SET name_pinyin = :name_pinyin
                            WHERE user_id = :user_id
                            """
                        ),
                        {"name_pinyin": pinyin_value, "user_id": user_id},
                    )
    except Exception as e:
        logger.warning(f"ensure sys_user.name_pinyin failed: {e}")


_ensure_sys_user_name_pinyin_column_and_backfill()


def _ensure_sys_user_work_order_no_column() -> None:
    try:
        engine_url = str(shared_engine.url)
        if not engine_url.startswith("mysql"):
            return

        with shared_engine.begin() as conn:
            exists = conn.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'sys_user'
                      AND COLUMN_NAME = 'work_order_no'
                    """
                )
            ).scalar()

            if int(exists or 0) == 0:
                conn.execute(
                    text(
                        "ALTER TABLE sys_user "
                        "ADD COLUMN work_order_no VARCHAR(100) NULL COMMENT '工单号'"
                    )
                )
    except Exception as e:
        logger.warning(f"ensure sys_user.work_order_no failed: {e}")


_ensure_sys_user_work_order_no_column()

LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"
REDIS_URL = os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL


def ensure_local_redis_url(url: str) -> str:
    try:
        parsed = urlparse(url)
        host = parsed.hostname
    except Exception:
        return LOCAL_REDIS_FALLBACK_URL
    if host in {"localhost", "127.0.0.1", "::1"}:
        return url
    return LOCAL_REDIS_FALLBACK_URL


REDIS_URL = ensure_local_redis_url(REDIS_URL)


def _extract_bearer_token(request: Request) -> str | None:
    auth = request.headers.get("Authorization") or request.headers.get("authorization")
    if auth and auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return None


async def _resolve_session_enc_key(request: Request) -> bytes | None:
    """按 JWT 的 jti 取会话级 AES-256-GCM 密钥。

    取不到（无 token / token 无效 / 未登录 / Redis 不可用）返回 None，
    调用方回退旧固定密钥路径，保证未升级客户端不受影响。
    """
    token = _extract_bearer_token(request)
    if not token:
        return None
    try:
        payload = verify_token(token)
        jti = payload.get("jti") if isinstance(payload, dict) else None
        if not jti:
            return None
        return await get_session_key(jti)
    except Exception:
        return None


# ── 不参与加密中间件的路径（二进制流 / 静态资源）──
# WHY: 这些响应不是 JSON，加密无意义；且 <video>/<img>/<a download> 由浏览器
#   直接发起，天然不带 X-Encryption-Mode。若仍走加密判定，会被误判成
#   「未声明模式的 legacy 客户端」：既产生大量无效 WARNING，也会在严格模式
#   （ENCRYPTION_SESSION_ONLY=true）下被 400 拒绝，导致图片/视频预览全部失效。
_BINARY_PATH_PREFIXES = (
    "/data",
    "/map",
    "/sc_ckxs/files",
    "/sc_qjgl/files",
    "/sc_collection/files",
)

# ── legacy（固定密钥）通道使用量统计 ──
# WHY: H1「固定弱密钥」无法单侧关闭——老客户端仍用它加密。要判断何时能安全
#   开启 ENCRYPTION_SESSION_ONLY=true，必须先量化 legacy 存量。这里按 5 分钟
#   汇总一次 TOP 路径，避免逐条刷屏（原先每条都打 WARNING）。
_LEGACY_USAGE_TOTAL = 0
_LEGACY_USAGE_BY_PATH: dict[str, int] = {}
_LEGACY_USAGE_LAST_FLUSH = 0.0
_LEGACY_USAGE_FLUSH_INTERVAL = 300.0


def _record_legacy_usage(path: str) -> None:
    """累计 legacy 通道使用次数，每 5 分钟输出一次汇总。"""
    global _LEGACY_USAGE_TOTAL, _LEGACY_USAGE_LAST_FLUSH
    _LEGACY_USAGE_TOTAL += 1
    # 把数字段归一化，避免 /point/31414 之类把统计表撑爆
    bucket = re.sub(r"/\d+(?=/|$)", "/{id}", path)
    _LEGACY_USAGE_BY_PATH[bucket] = _LEGACY_USAGE_BY_PATH.get(bucket, 0) + 1

    now = time.monotonic()
    if now - _LEGACY_USAGE_LAST_FLUSH < _LEGACY_USAGE_FLUSH_INTERVAL:
        return
    _LEGACY_USAGE_LAST_FLUSH = now
    top = sorted(
        _LEGACY_USAGE_BY_PATH.items(), key=lambda item: item[1], reverse=True
    )[:8]
    logger.warning(
        "encryption_legacy_usage_5m total=%d top=%s", _LEGACY_USAGE_TOTAL, top
    )
    _LEGACY_USAGE_BY_PATH.clear()


# ── 客户端加密能力升级率统计 ──
# WHY: H1 的最终开关（ENCRYPTION_SESSION_ONLY=true）能不能开，取决于「客户端
#   是否已声明 X-Encryption-Mode」。只听小程序研发说「代码支持了」不够——必须
#   看线上真实请求头。这里按 5 分钟聚合 declared 模式 + UA 类别，
#   日志关键字 `encryption_mode_usage_5m`。
#
# 判读方法：
#   modes 中出现 gcm / cbc-hmac  → 已有新版客户端在跑（发版生效）
#   modes 全是 legacy            → 线上仍是旧版，禁止开启严格模式
_MODE_USAGE_TOTAL = 0
_MODE_USAGE_BY_MODE: dict[str, int] = {}
_MODE_USAGE_BY_MODE_UA: dict[str, int] = {}
# 新通道（gcm / cbc-hmac）的路径分布：判断是「小程序业务调用」还是「自测探活」
_MODE_USAGE_NEW_PATHS: dict[str, int] = {}
_MODE_USAGE_LAST_FLUSH = 0.0
_MODE_USAGE_FLUSH_INTERVAL = float(
    os.getenv("ENCRYPTION_USAGE_FLUSH_SECONDS") or "300"
)
# 新版客户端首次出现时立即告警一次（不必等 5 分钟窗口）
_MODE_USAGE_NEW_CLIENT_SEEN: set[str] = set()


def _classify_client_ua(ua: str) -> str:
    """把 UA 粗分。顺序很重要：先排除开发工具，否则会被误判成真实小程序。

    为什么要单独识别 wechatdevtools（2026-11-25 实测踩坑）：
      微信开发者工具的 UA 也含 MicroMessenger，会被归为 wechat-webview，
      看起来像「线上新版小程序已生效」，实际只是研发本地调试。
    """
    low = (ua or "").lower()
    if "wechatdevtools" in low or "wechatide" in low:
        return "devtools"          # 研发自测，不代表用户升级
    if "miniprogram" in low:
        return "miniapp"
    if "micromessenger" in low:
        return "wechat-webview"
    if low.startswith("python") or "curl" in low or "wget" in low:
        return "script"
    return "other"


def _record_mode_usage(declared: str, ua: str, path: str = "", ip: str = "") -> None:
    """累计每个请求声明的加密模式，每 5 分钟输出一次分布。"""
    global _MODE_USAGE_TOTAL, _MODE_USAGE_LAST_FLUSH
    mode = (declared or "").strip().lower() or "legacy"
    kind = _classify_client_ua(ua)
    _MODE_USAGE_TOTAL += 1

    # 新通道首次出现 → 立即 WARNING（发版是否生效的第一手证据）
    # 记录 path / ip / 完整 UA：
    #   path 用于区分「业务接口调用」与「只是 /auth/ping 探活」
    #   完整 UA 用于区分「线上版小程序」与「体验版/开发版自测」
    # key 用 "mode:kind" 而不是只按 mode：
    # WHY (2026-11-25 实测踩坑)：只看 mode 时，研发工具(devtools)先上报 cbc-hmac
    # 就把集合占住，真正线上用户首次出现时被静默跳过 → 漏掉发版生效的第一手证据。
    seen_key = f"{mode}:{kind}"
    if (
        mode not in ("legacy", "none")
        and kind not in ("devtools", "script")   # 研发自测不构成发版证据
        and seen_key not in _MODE_USAGE_NEW_CLIENT_SEEN
    ):
        _MODE_USAGE_NEW_CLIENT_SEEN.add(seen_key)
        logger.warning(
            "encryption_new_client_first_seen mode=%s ua_kind=%s path=%s ip=%s ua=%s",
            mode,
            kind,
            path or "-",
            ip or "-",
            (ua or "-")[:220],
        )

    # 研发工具首次使用新通道 → 单独告警（证明代码已支持，但不代表已发版）
    dev_key = f"devtools:{mode}"
    if kind == "devtools" and mode not in ("legacy", "none") and dev_key not in _MODE_USAGE_NEW_CLIENT_SEEN:
        _MODE_USAGE_NEW_CLIENT_SEEN.add(dev_key)
        logger.warning(
            "encryption_devtools_new_mode mode=%s path=%s "
            "note=code_supported_but_not_evidence_of_release ua=%s",
            mode,
            path or "-",
            (ua or "-")[:220],
        )

    # 新通道路径分布（legacy 路径另有 _record_legacy_usage 统计）
    if mode in ("gcm", "cbc-hmac") and path:
        bucket = re.sub(r"/\d+(?=/|$)", "/{id}", path)
        _MODE_USAGE_NEW_PATHS[bucket] = _MODE_USAGE_NEW_PATHS.get(bucket, 0) + 1
    _MODE_USAGE_BY_MODE[mode] = _MODE_USAGE_BY_MODE.get(mode, 0) + 1
    combo = f"{mode}/{kind}"
    _MODE_USAGE_BY_MODE_UA[combo] = _MODE_USAGE_BY_MODE_UA.get(combo, 0) + 1

    now = time.monotonic()
    if now - _MODE_USAGE_LAST_FLUSH < _MODE_USAGE_FLUSH_INTERVAL:
        return
    _MODE_USAGE_LAST_FLUSH = now
    top_new = sorted(
        _MODE_USAGE_NEW_PATHS.items(), key=lambda item: item[1], reverse=True
    )[:8]
    logger.warning(
        "encryption_mode_usage_5m total=%d modes=%s mode_ua=%s new_paths=%s",
        _MODE_USAGE_TOTAL,
        dict(sorted(_MODE_USAGE_BY_MODE.items())),
        dict(sorted(_MODE_USAGE_BY_MODE_UA.items())),
        top_new,
    )
    _MODE_USAGE_BY_MODE.clear()
    _MODE_USAGE_BY_MODE_UA.clear()
    _MODE_USAGE_NEW_PATHS.clear()


class CryptoMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path or ""
        # 静态资源 / 二进制流跳过加密中间件
        if path.startswith(_BINARY_PATH_PREFIXES):
            return await call_next(request)

        # 客户端加密能力统计（不参与任何判定，仅记录）
        _record_mode_usage(
            request.headers.get("X-Encryption-Mode") or "",
            request.headers.get("user-agent") or "",
            path,
            request.headers.get("x-real-ip")
            or request.headers.get("x-forwarded-for")
            or (request.client.host if request.client else ""),
        )

        # 同时检查环境变量和请求头
        enable_encryption_env = (
            os.getenv("ENABLE_ENCRYPTION", "false").lower() == "true"
        )
        client_requested_encryption = (
            request.headers.get("X-Content-Encrypted") == "true"
        )

        if (
            path in {"/auth/wechat/login", "/auth/wechat/phone-login"}
            or path.startswith("/public")
            or (path.startswith("/lottery") and path != "/lottery/config/list/by-phone")
        ):
            enable_encryption_env = False

        should_process = enable_encryption_env or client_requested_encryption

        # 会话级密钥（AES-256-GCM）；取不到则回退旧固定密钥路径
        session_enc_key = await _resolve_session_enc_key(request) if should_process else None
        # 灰度开关：为 true 时拒绝无会话密钥的加密请求（阶段 2 才开，默认关闭）
        # 严格模式（ENCRYPTION_SESSION_ONLY）：
        #   true  → 只允许新通道；未声明 X-Encryption-Mode 的加密请求一律 400，
        #           彻底停用「旧固定密钥 + AES-128-CBC」的老版本加密。
        #   false → 兼容模式；未声明时仍回退 legacy，但打 WARNING 便于统计存量。
        strict_mode = os.getenv("ENCRYPTION_SESSION_ONLY", "false").lower() == "true"
        # ── 算法模式选择 ──────────────────────────────────────────────
        # 客户端声明的模式（仅认这三个值）：
        #   gcm       AES-256-GCM
        #   cbc-hmac  AES-256-CBC + HMAC（crypto-js 等不支持 GCM 的客户端）
        #   none      响应明文（登录/刷新等密钥分发接口用）
        #
        # ⚠️ 关键：**未声明时必须回退旧固定密钥（legacy），绝不能默认 gcm**。
        # WHY（2026-11-18 线上故障教训）：
        #   老版本小程序/桌面端已登录 → 带 Authorization → 能取到会话密钥，
        #   但它仍然用旧的「固定密钥 + AES-128-CBC」加密 payload，且不带
        #   X-Encryption-Mode 头。若此时默认 gcm，后端会拿会话密钥去解旧 CBC
        #   密文 → gcm auth failed（MAC check failed）→ 小程序报「响应解密失败」。
        #   因此「未声明」必须等价于「走旧路径」，才能保证零回归。
        declared = (request.headers.get("X-Encryption-Mode") or "").strip().lower()

        if declared == "cbc-hmac":
            enc_mode, req_mode = "cbc-hmac", "cbc-hmac"
        elif declared == "gcm":
            enc_mode, req_mode = "gcm", "gcm"
        elif declared == "none":
            # WHY 需要 none：登录响应是密钥分发的载体，客户端此时没有会话密钥，
            # 只能靠客户端预置的固定密钥解密（鸡生蛋）。允许客户端声明明文响应后，
            # 新版本客户端即可完全不依赖固定密钥，存量清零后可直接删除旧 Key/IV。
            # 安全性：响应仍处于 HTTPS 之内；且需由客户端主动声明，非默认行为。
            # 迁移完成后把 ENCRYPTION_ALLOW_NONE 设为 false 即可关闭这条通道。
            allow_none = os.getenv("ENCRYPTION_ALLOW_NONE", "true").lower() == "true"
            if allow_none:
                enc_mode, req_mode = "none", "gcm"   # none 只关响应加密，请求按 gcm
            else:
                # 开关已关闭：退回 legacy（保持老客户端行为），不做新通道
                enc_mode, req_mode = "legacy", "legacy"
        else:
            # 未声明模式：老客户端特征
            if strict_mode and should_process:
                # 严格模式：明确拒绝，引导前端升级（不再接受老版本固定密钥加密）
                logger.warning(
                    "encryption_mode_undeclared_rejected path=%s ip=%s method=%s ua=%s",
                    path,
                    request.client.host if request.client else "-",
                    request.method,
                    (request.headers.get("user-agent") or "-")[:60],
                )
                return Response(
                    content=json.dumps({
                        "detail": (
                            "客户端版本过旧：请升级后重试。"
                            "加密请求必须携带 X-Encryption-Mode 头"
                            "（cbc-hmac / gcm / none）。"
                        ),
                        "code": "CLIENT_ENCRYPTION_OUTDATED",
                    }).encode("utf-8"),
                    status_code=400,
                    media_type="application/json",
                )
            # 兼容模式：仍回退 legacy，但记录以便统计老客户端存量
            logger.warning(
                "encryption_mode_undeclared_legacy path=%s ip=%s method=%s ua=%s",
                path,
                request.client.host if request.client else "-",
                request.method,
                (request.headers.get("user-agent") or "-")[:60],
            )
            enc_mode, req_mode = "legacy", "legacy"

        # legacy 通道（固定密钥）使用量统计：关闭它的决策依据
        if enc_mode == "legacy" and should_process:
            _record_legacy_usage(path)

        # 只有 cbc-hmac / gcm 才真正需要会话密钥；
        # none 模式（登录前 / 刷新）天然没有会话密钥，不能算异常，否则每次登录都会刷噪音日志。
        needs_session_key = enc_mode in ("cbc-hmac", "gcm")
        use_session_key = needs_session_key and session_enc_key is not None

        if needs_session_key and session_enc_key is None and should_process:
            # ⚠️ 关键：客户端已声明新通道，但服务端拿不到会话密钥（token 过期 /
            # 密钥过期 / 被踢下线 / Redis 异常）。
            # WHY 必须直接返回 401 而不是「用旧固定密钥加密响应」：
            #   前端会按 cbc-hmac 规则去解，而 legacy 是 base64 标准编码 + 无 HMAC，
            #   前端必然解密失败（线上表现为 statusCode 200 却报
            #   「响应解密失败 / INVALID_ENCODING」），且无法自愈。
            #   返回明文 401 + SESSION_KEY_MISSING 后，前端会先 refresh 换新密钥
            #   再重试，链路可恢复。
            logger.warning(
                "encryption_session_key_missing path=%s ip=%s declared=%s ua=%s",
                path,
                request.client.host if request.client else "-",
                declared,
                (request.headers.get("user-agent") or "-")[:60],
            )
            return Response(
                content=json.dumps({
                    "detail": "会话密钥缺失或已过期，请重新登录",
                    "code": "SESSION_KEY_MISSING",
                }).encode("utf-8"),
                status_code=401,
                media_type="application/json",
                headers={"X-Encryption-Mode": "none"},
            )

        encrypt_response = should_process and enc_mode != "none"

        def _session_decrypt(payload_text: str):
            if req_mode == "cbc-hmac":
                return decrypt_cbc_hmac(session_enc_key, payload_text)
            if req_mode == "legacy":
                return decrypt_data(payload_text)
            return decrypt_gcm(session_enc_key, payload_text)

        # 1. 处理请求解密
        if should_process:
            logger.debug("Checking encryption for %s %s", request.method, path)
            # A. 处理 Body 解密 (针对 POST, PUT, PATCH)
            if request.method in ["POST", "PUT", "PATCH"]:
                content_type = request.headers.get("Content-Type", "")
                if "application/json" in content_type:
                    try:
                        body = await request.body()
                        if body:
                            data = json.loads(body)
                            if isinstance(data, dict) and "payload" in data:
                                logger.debug("Decrypting %s request body for %s", request.method, path)
                                if use_session_key:
                                    decrypted_data = _session_decrypt(data["payload"])
                                elif req_mode != "legacy":
                                    # 声明了新通道但拿不到会话密钥（token 过期等）
                                    return Response(
                                        content=json.dumps({
                                            "detail": "会话密钥缺失或已过期，请重新登录",
                                            "code": "SESSION_KEY_MISSING",
                                        }).encode("utf-8"),
                                        status_code=401,
                                        media_type="application/json",
                                    )
                                else:
                                    decrypted_data = decrypt_data(data["payload"])
                                decrypted_body = json.dumps(decrypted_data).encode(
                                    "utf-8"
                                )

                                # 重新构建请求体并更新缓存
                                async def receive():
                                    return {
                                        "type": "http.request",
                                        "body": decrypted_body,
                                    }

                                request._receive = receive
                                # 关键修复：覆盖 Starlette Request 内部缓存的 _body，确保 FastAPI 的 Body 依赖能读取到解密后的内容
                                request._body = decrypted_body

                                # 同时更新 Content-Length 头部，防止某些校验逻辑出错
                                headers = dict(request.headers)
                                headers["content-length"] = str(len(decrypted_body))
                                request._headers = Response().headers.__class__(
                                    headers
                                )  # 更新请求头
                    except Exception as e:
                        logger.error(
                            f"Request body decryption failed: {e}", exc_info=True
                        )
                        if (
                            path in {"/auth/wechat/login", "/auth/wechat/phone-login"}
                            and client_requested_encryption
                        ):
                            return Response(
                                content=json.dumps(
                                    {"detail": "Request body decryption failed"}
                                ).encode("utf-8"),
                                status_code=400,
                                media_type="application/json",
                            )

            # B. 处理 GET 请求参数解密 (如果参数被包装在 payload 查询参数中)
            elif request.method == "GET":
                payload = request.query_params.get("payload")
                if payload:
                    try:
                        import urllib.parse

                        # 明确进行 URL 解码，防止前端 encodeURIComponent 导致的问题
                        decoded_payload = urllib.parse.unquote(payload)
                        logger.debug("Decrypting GET query params for %s", request.url.path)
                        if use_session_key:
                            decrypted_params = _session_decrypt(decoded_payload)
                        else:
                            decrypted_params = decrypt_data(decoded_payload)
                        if isinstance(decrypted_params, dict):
                            # 通过修改 scope 来更新 FastAPI 识别的查询参数
                            new_query_string = urllib.parse.urlencode(
                                decrypted_params
                            ).encode("utf-8")
                            request.scope["query_string"] = new_query_string
                            # 清除 Starlette 缓存的 query_params
                            if hasattr(request, "_query_params"):
                                del request._query_params
                            logger.info(
                                f"Successfully decrypted query params keys: {list(decrypted_params.keys())}"
                            )
                    except Exception as e:
                        logger.error(
                            f"Query params decryption failed: {e}", exc_info=True
                        )

        # 2. 执行后续逻辑
        response = await call_next(request)

        # 客户端声明不需要响应加密：回一个标识头便于联调自查
        if enc_mode == "none":
            response.headers["X-Encryption-Mode"] = "none"

        # 3. 处理响应加密 (全局支持，包括 GET)
        if encrypt_response:
            content_type = response.headers.get("Content-Type", "")
            if "text/event-stream" in content_type:
                return response

            if "application/json" in content_type:
                logger.debug("Checking response encryption for %s, status: %s", request.url.path, response.status_code)
                response_body = b""
                async for chunk in response.body_iterator:
                    response_body += chunk

                headers = dict(response.headers)
                if "content-length" in headers:
                    del headers["content-length"]

                if not response_body:
                    return Response(
                        content=b"",
                        status_code=response.status_code,
                        headers=headers,
                        media_type="application/json",
                    )

                try:
                    data = json.loads(response_body)
                    if isinstance(data, dict) and "payload" in data:
                        return Response(
                            content=response_body,
                            status_code=response.status_code,
                            headers=headers,
                            media_type="application/json",
                        )

                    logger.debug("Encrypting %s response for %s", request.method, request.url.path)
                    if use_session_key:
                        if enc_mode == "cbc-hmac":
                            encrypted_payload = encrypt_cbc_hmac(session_enc_key, data)
                        else:
                            encrypted_payload = encrypt_gcm(session_enc_key, data)
                    else:
                        # legacy：老客户端，用旧固定密钥加密，保证其能解
                        encrypted_payload = encrypt_data(data)
                    encrypted_body = json.dumps({"payload": encrypted_payload}).encode(
                        "utf-8"
                    )

                    headers["X-Content-Encrypted"] = "true"
                    return Response(
                        content=encrypted_body,
                        status_code=response.status_code,
                        headers=headers,
                        media_type="application/json",
                    )
                except Exception as e:
                    logger.error(f"Response encryption failed: {e}", exc_info=True)
                    return Response(
                        content=response_body,
                        status_code=response.status_code,
                        headers=headers,
                        media_type="application/json",
                    )

        return response


class AuthGuardMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path or ""
        client_ip = request.client.host if request.client else "-"

        if request.method == "OPTIONS":
            return await call_next(request)

        # 排除路径：认证、静态数据、地图页面、应用列表（免登录可查看入口）
        if (
            path.startswith("/data")
            or path.startswith("/auth")
            or path.startswith("/public")
            or path.startswith("/sc_ckxs/files")   # 视频/图片由 <video>/<img> 标签直接请求，无法带 Authorization 头；改为 query token 校验
            or path.startswith("/sc_qjgl/files")   # 同上：现场照片/视频
            or path.startswith("/sc_collection/files")  # 附件预览：端点内部校验 Bearer 或短期签名
            or path.startswith("/map")                 # 用户侧地图（nginx 剥掉 /api/ 后为 /map）
            or path.startswith("/apps")                # 应用列表免登录可查看入口，授权状态由端点内自行判断
            or (path.startswith("/lottery") and path != "/lottery/config/list/by-phone")
        ):
            return await call_next(request)

        authorization = request.headers.get("Authorization") or request.headers.get(
            "authorization"
        )
        if not authorization:
            logger.warning(
                "auth_guard_failed reason=missing_authorization path=%s ip=%s",
                path,
                client_ip,
            )
            return Response(
                content=json.dumps({"detail": "Not authenticated"}).encode("utf-8"),
                status_code=401,
                media_type="application/json",
            )

        # 统一提取 Bearer Token
        parts = authorization.split(" ", 1)
        if len(parts) != 2 or parts[0].lower() != "bearer":
            logger.warning(
                "auth_guard_failed reason=invalid_authorization_header path=%s ip=%s",
                path,
                client_ip,
            )
            return Response(
                content=json.dumps({"detail": "Invalid authorization header"}).encode("utf-8"),
                status_code=401,
                media_type="application/json",
            )

        token = parts[1].strip()
        try:
            # 1. 验证 JWT 签名与有效期
            payload = verify_token(token)
            # 2. 检查 JTI 黑名单（即时吊销：logout / force-logout / 新登录踢下线 后立即失效）
            jti = payload.get("jti") if isinstance(payload, dict) else None
            if jti:
                jti_reason = await _get_jti_blacklist_reason(jti)
                if jti_reason:
                    # 用户可读的提示消息映射
                    _reason_messages = {
                        "kicked_by_new_login": "您的账号已在其他设备登录，当前会话已失效，请重新登录",
                        "force_logout": "您的账号已被管理员强制下线",
                        "logout": "您已退出登录",
                        "refreshed": "会话已刷新，请使用新令牌",
                        "password_changed": "密码已修改，请重新登录",
                    }
                    detail = _reason_messages.get(jti_reason, "令牌已失效，请重新登录")
                    logger.warning(
                        "auth_guard_failed reason=jti_blacklisted path=%s ip=%s jti=%s jti_reason=%s",
                        path,
                        client_ip,
                        jti[:12],
                        jti_reason,
                    )
                    return Response(
                        content=json.dumps({"detail": detail}).encode("utf-8"),
                        status_code=401,
                        media_type="application/json",
                    )
        except Exception as e:
            status_code = 401
            detail = str(e)

            # 如果是 HTTPException (由 verify_token 抛出)，提取状态码
            from fastapi import HTTPException

            if isinstance(e, HTTPException):
                status_code = e.status_code
                detail = e.detail

            logger.warning(
                "auth_guard_failed reason=token_rejected path=%s ip=%s status=%s detail=%s token_fp=%s",
                path,
                client_ip,
                status_code,
                detail,
                _token_fingerprint(token),
            )
            return Response(
                content=json.dumps({"detail": detail}).encode("utf-8"),
                status_code=status_code,
                media_type="application/json",
            )
        return await call_next(request)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 蓝军/取证附件目录：xcx_data/sc/ljsj、xcx_data/sc/qzsj
    ensure_upload_dirs()

    # 启动时的逻辑：初始化 Redis 缓存
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        # 检查 redis 是否可用
        await redis.ping()
        FastAPICache.init(RedisBackend(redis), prefix="fastapi-cache")
        logger.info("Redis 缓存初始化成功")
    except Exception as e:
        logger.warning(f"Redis 连接失败，缓存功能将不可用: {e}")

    await ws_service.startup()
    retention_task = asyncio.create_task(retention_loop())
    # 附件清理补偿循环：定期重试删除失败的文件，避免孤儿文件堆积
    file_cleanup_task = asyncio.create_task(file_cleanup_loop())
    # 蓝军/取证：清理过期未绑定附件
    sc_collection_cleanup_task = asyncio.create_task(unbound_file_cleanup_loop())

    yield

    for task in (retention_task, file_cleanup_task, sc_collection_cleanup_task):
        task.cancel()
        try:
            await task
        except Exception:  # noqa: BLE001, S110 - 任务取消抛 CancelledError 属预期，原样忽略
            pass
    await ws_service.shutdown()


app = FastAPI(
    title="WXApp Backend",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url="/openapi.json",
)


class SecurityHeaderMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        if 'server' in response.headers:
            del response.headers['server']

        set_cookie = response.headers.get('Set-Cookie')
        if set_cookie and 'sl-session' in set_cookie:
            cookie_parts = [part.strip() for part in set_cookie.split(';')]
            new_parts = [cookie_parts[0]]
            has_secure = False
            has_samesite = False
            has_httponly = False
            for part in cookie_parts[1:]:
                lower = part.lower()
                if lower == 'secure':
                    has_secure = True
                if lower.startswith('samesite'):
                    has_samesite = True
                if lower == 'httponly':
                    has_httponly = True
                if lower != 'secure' and not lower.startswith('samesite'):
                    new_parts.append(part)
            if not has_secure:
                new_parts.append('Secure')
            if not has_samesite:
                new_parts.append('SameSite=Strict')
            if not has_httponly:
                new_parts.append('HttpOnly')
            response.headers['Set-Cookie'] = '; '.join(new_parts)

        return response


@app.exception_handler(CollectionAPIError)
async def collection_api_error_handler(request: Request, exc: CollectionAPIError):
    """蓝军收集 / 取证收集：返回稳定的 error_code 供前端分类处理。"""
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "error_code": exc.error_code},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.error(
        f"Unhandled exception: {request.method} {request.url.path}", exc_info=True
    )
    return JSONResponse(status_code=500, content={"detail": "Internal Server Error"})


# 全局鉴权中间件
app.add_middleware(AuthGuardMiddleware)

# 加密中间件（放在 CORS 之后，业务逻辑之前）
app.add_middleware(CryptoMiddleware)

# CORS
# WHY 不用 ["*"]：allow_origins=["*"] 与 allow_credentials=True 组合会让任意站点
# 携带凭据发起跨域请求并读取响应。改为显式 Origin 白名单（可在 .env 覆盖）。
# 说明：微信小程序 wx.request 不受浏览器 CORS 限制，本白名单只为可能的
# web-view / 同域页面保留，收紧后不影响小程序。
CORS_ALLOW_ORIGINS = [
    origin.strip()
    for origin in (
        os.getenv("CORS_ALLOW_ORIGINS")
        or "https://www.example.com,https://example.com"
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOW_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    # 让前端能读到加密相关响应头
    expose_headers=["X-Content-Encrypted", "X-Encryption-Mode"],
    max_age=600,
)

app.add_middleware(SecurityHeaderMiddleware)

app.include_router(auth.router)
app.include_router(ai.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(notice.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(apps.router)  # 应用列表免登录，授权状态由端点内自行判断
app.include_router(yw_yhzz.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(jk_sjxs.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(jk_jkyw.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(jk_zxng.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_ckxs.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_ckxs.files_router)  # 文件下载：无全局认证，端点内部自行校验 query token
app.include_router(sc_ckxs_ocr.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_qjgl.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_wifi.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(task_progress_detail.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_xcbj.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_ljsj.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_qzsj.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_collection.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(sc_collection.files_router)  # 文件内容：端点内部校验 Bearer 或短期签名
app.include_router(yw_bgwh.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(chat.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(chat_ws.router)
app.include_router(config.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(workflow.router, dependencies=[Depends(auth.get_current_user)])
app.include_router(workflow_instance.router, dependencies=[Depends(auth.get_current_user)])

# 挂载静态资源目录 (img, apk, svg)
backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
default_data_dir = os.path.join(backend_dir, "data")
data_dir = os.getenv("DATA_DIR") or default_data_dir
if not os.path.exists(data_dir):
    os.makedirs(data_dir, exist_ok=True)
avatar_dir = os.path.join(backend_dir, "df_admin", "upload_path", "avatar")
if not os.path.exists(avatar_dir):
    os.makedirs(avatar_dir, exist_ok=True)
app.mount("/data/avatar", StaticFiles(directory=avatar_dir), name="avatar")

bgwh_img_dir = "/root/diaofuyuan/backend/Dash-FastAPI-Admin-master/data/bgwh/imgs"
bgwh_video_dir = "/root/diaofuyuan/backend/Dash-FastAPI-Admin-master/data/bgwh/video"
os.makedirs(bgwh_img_dir, exist_ok=True)
os.makedirs(bgwh_video_dir, exist_ok=True)
app.mount("/data/bgwh/imgs", StaticFiles(directory=bgwh_img_dir), name="bgwh_imgs")
app.mount("/data/bgwh/video", StaticFiles(directory=bgwh_video_dir), name="bgwh_video")

# 用户侧地图静态页面（免鉴权，由页面内 JS 自行携带 token 调用 API）
# 前端文件统一放在 frontend/app/map 目录下
map_static_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "app", "map"))
if not os.path.exists(map_static_dir):
    os.makedirs(map_static_dir, exist_ok=True)
app.mount("/map", StaticFiles(directory=map_static_dir, html=True), name="map_static")

app.mount("/data", StaticFiles(directory=data_dir), name="data")


@app.get("/")
def read_root(_user=Depends(auth.get_current_user)):
    return {"message": "Welcome to WXApp Backend API"}
