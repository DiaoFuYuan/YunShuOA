import os
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker

from .env import load_dotenv  # noqa: F401  — 触发 .env 加载

# ──────────────────────────────────────────────────────────────
# 数据库 URL
#   SHARED_DB_URL   → 共享管理库 (sys_AppData)
#   BIZ_DB_URL      → 业务库     (biz_CoreData)
#   WORKFLOW_DB_URL → 工作流库   (workflow_db)
#   DATABASE_URL    → 兼容旧配置，当新变量未设置时作为回退
# ──────────────────────────────────────────────────────────────
_FALLBACK = os.getenv("DATABASE_URL", "sqlite:///./app.db")
SHARED_DB_URL: str = os.getenv("SHARED_DB_URL", _FALLBACK)
BIZ_DB_URL: str = os.getenv("BIZ_DB_URL", _FALLBACK)
WORKFLOW_DB_URL: str = os.getenv("WORKFLOW_DB_URL", _FALLBACK)


def _env_int(name: str, default: int) -> int:
    """读取整型环境变量，非法/空值回退默认值。"""
    raw = (os.getenv(name) or "").strip().strip("'").strip('"')
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


# 本模块会为 3 个库（shared / biz / workflow）各建一个引擎，
# 单 worker 最大连接数 = 3 × (DB_POOL_SIZE + DB_MAX_OVERFLOW)。
# 生产为 8 个 gunicorn worker，必须满足：
#   8 × 3 × (pool + overflow) + 其它服务（Dash 后端等） < MySQL max_connections
# 默认 8 + 4 = 12/引擎 → 288/8worker，配合 MySQL max_connections=500 留足余量。
# 历史值 20 + 5 = 25/引擎 → 600，与 MySQL 编译默认上限 151 严重超配，
# 曾导致 (1040, 'Too many connections')，使派单部门层级加载失败。
DB_POOL_SIZE = _env_int("DB_POOL_SIZE", 8)
DB_MAX_OVERFLOW = _env_int("DB_MAX_OVERFLOW", 4)
DB_POOL_TIMEOUT = _env_int("DB_POOL_TIMEOUT", 30)
DB_POOL_RECYCLE = _env_int("DB_POOL_RECYCLE", 3600)


def _make_engine(url: str):
    if url.startswith("sqlite"):
        return create_engine(
            url,
            connect_args={"check_same_thread": False},
            pool_pre_ping=True,
        )
    return create_engine(
        url,
        pool_size=DB_POOL_SIZE,
        max_overflow=DB_MAX_OVERFLOW,
        pool_timeout=DB_POOL_TIMEOUT,
        pool_recycle=DB_POOL_RECYCLE,
        pool_pre_ping=True,
    )


# ──────────────────────────────────────────────────────────────
# 共享管理库 (sys_AppData)
# 包含: sys_user, sys_user_sessions, sys_notice, wx_chat_*, etc.
# ──────────────────────────────────────────────────────────────
shared_engine = _make_engine(SHARED_DB_URL)
SharedSessionLocal = sessionmaker(
    autocommit=False, autoflush=False, bind=shared_engine
)
SharedBase = declarative_base()


def get_shared_db():
    db = SharedSessionLocal()
    try:
        yield db
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────
# 业务库 (biz_CoreData)
# 包含: yw_yhzz, jk_sjxs, yw_bgwh
# ──────────────────────────────────────────────────────────────
biz_engine = _make_engine(BIZ_DB_URL)
BizSessionLocal = sessionmaker(
    autocommit=False, autoflush=False, bind=biz_engine
)
BizBase = declarative_base()


def get_biz_db():
    db = BizSessionLocal()
    try:
        yield db
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────
# 工作流库 (workflow_db)
# 包含: wf_flow_definition, wf_instance, wf_instance_log, etc.
# ──────────────────────────────────────────────────────────────
workflow_engine = _make_engine(WORKFLOW_DB_URL)
WorkflowSessionLocal = sessionmaker(
    autocommit=False, autoflush=False, bind=workflow_engine
)
WorkflowBase = declarative_base()


def get_workflow_db():
    db = WorkflowSessionLocal()
    try:
        yield db
    finally:
        db.close()


# ──────────────────────────────────────────────────────────────
# 向后兼容别名（原有代码在未完成替换前仍可使用）
# ──────────────────────────────────────────────────────────────
engine = shared_engine
Base = SharedBase
SessionLocal = SharedSessionLocal


def get_db():
    """向后兼容：等同于 get_shared_db。新代码请直接使用 get_shared_db / get_biz_db。"""
    db = SharedSessionLocal()
    try:
        yield db
    finally:
        db.close()
