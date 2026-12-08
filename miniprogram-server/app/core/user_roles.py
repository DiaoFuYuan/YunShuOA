"""
用户角色判定（2026-12-05 H1 修复）

为什么不能用 ``sys_user.user_type``：
- Dash 侧 ``sys_user.user_type`` 的默认值是 ``'0'``，语义是「系统用户」，
  6/9/1/8 等取值另有身份授权用途，**它从来不是权限标记**。
- Functions_web 旧实现把 ``user_type == '00'`` 当作「小程序普通用户」，
  但库中 1875 个有效用户没有任何一个是 ``'00'``（全部为 ``'0'``），于是
  ``is_admin()`` 对**所有人**都成立 →
      · ``GET /auth/users`` 任意用户可拉全量用户资料
      · 收集管理 admin 接口（列表/审核/删除）任意用户可用
      · 附件归属校验 ``can_read_file`` 对任意文件放行
      · 流程实例详情可被任意用户查看
- 结论：权限判定必须读 ``sys_user_role`` + ``sys_admin_role.role_key``。

角色白名单可用环境变量覆盖（逗号分隔）：
- ``ADMIN_ROLE_KEYS``        全域管理语义的角色（默认
  admin,system_admin,market_admin,customer_admin,cloud_network_admin）
- ``SUPER_ADMIN_ROLE_KEYS``  可读取全量用户清单的角色（默认 admin,system_admin）

注意：``inverted_triangle_admin`` / ``market_specialty_admin`` 属**受限范围**
角色（分别只负责弃降、单个服务中心），默认不在白名单内，避免越权。
"""
from __future__ import annotations

import logging
import os
import threading
import time
from typing import FrozenSet, Optional

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from .database import SharedSessionLocal

logger = logging.getLogger(__name__)

_DEFAULT_ADMIN_ROLES = "admin,system_admin,market_admin,customer_admin,cloud_network_admin"
_DEFAULT_SUPER_ADMIN_ROLES = "admin,system_admin"


def _parse_roles(env_name: str, fallback: str) -> FrozenSet[str]:
    raw = (os.getenv(env_name) or "").strip() or fallback
    items = {item.strip().lower() for item in raw.split(",") if item.strip()}
    if not items:
        items = {item.strip().lower() for item in fallback.split(",") if item.strip()}
    return frozenset(items)


ADMIN_ROLE_KEYS: FrozenSet[str] = _parse_roles("ADMIN_ROLE_KEYS", _DEFAULT_ADMIN_ROLES)
SUPER_ADMIN_ROLE_KEYS: FrozenSet[str] = _parse_roles(
    "SUPER_ADMIN_ROLE_KEYS", _DEFAULT_SUPER_ADMIN_ROLES
)

# 进程内短缓存：避免每个请求都查一次角色表。
# 角色变更最迟在 TTL 后生效；需要即时生效时调用 invalidate_role_cache()。
_CACHE_TTL_SECONDS = float(os.getenv("USER_ROLE_CACHE_TTL") or 60)
_cache: dict[int, tuple[float, FrozenSet[str]]] = {}
_cache_lock = threading.Lock()


def _query_role_keys(user_id: int) -> FrozenSet[str]:
    """从共享库读取用户当前生效的角色标识集合。

    任何数据库异常都返回空集合（fail-closed：宁可拒绝，不可误放行）。
    """
    session = SharedSessionLocal()
    try:
        rows = session.execute(
            text(
                """
                SELECT DISTINCT LOWER(r.role_key) AS role_key
                FROM sys_user_role ur
                JOIN sys_admin_role r ON r.role_id = ur.role_id
                WHERE ur.user_id = :user_id
                  AND r.del_flag = '0'
                  AND r.status = '0'
                  AND r.role_key IS NOT NULL
                  AND r.role_key <> ''
                """
            ),
            {"user_id": int(user_id)},
        ).fetchall()
        return frozenset(str(row[0]) for row in rows if row[0])
    except SQLAlchemyError as exc:
        logger.error("user_roles_query_failed user_id=%s err=%s", user_id, exc)
        return frozenset()
    finally:
        session.close()


def get_role_keys(user_id: Optional[int]) -> FrozenSet[str]:
    """返回用户角色标识集合（带进程内 TTL 缓存）。"""
    if not user_id:
        return frozenset()
    uid = int(user_id)
    now = time.monotonic()
    with _cache_lock:
        cached = _cache.get(uid)
        if cached and now - cached[0] < _CACHE_TTL_SECONDS:
            return cached[1]
    roles = _query_role_keys(uid)
    with _cache_lock:
        _cache[uid] = (now, roles)
    return roles


def invalidate_role_cache(user_id: Optional[int] = None) -> None:
    """清除角色缓存（全部或指定用户）。"""
    with _cache_lock:
        if user_id is None:
            _cache.clear()
        else:
            _cache.pop(int(user_id), None)


def has_any_role(user, role_keys: FrozenSet[str]) -> bool:
    """用户是否拥有 role_keys 中任一角色。"""
    if user is None or not role_keys:
        return False
    user_id = getattr(user, "id", None)
    if not user_id:
        return False
    return bool(get_role_keys(user_id) & role_keys)


def is_admin_user(user) -> bool:
    """全域管理员判定（收集管理 admin 接口、附件跨用户读取等）。"""
    return has_any_role(user, ADMIN_ROLE_KEYS)


def is_super_admin_user(user) -> bool:
    """超级/系统管理员判定（全量用户清单等高风险接口）。"""
    return has_any_role(user, SUPER_ADMIN_ROLE_KEYS)
