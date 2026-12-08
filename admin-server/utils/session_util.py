"""
Cookie 会话管理工具

推荐使用 HttpOnly Cookie 会话替代 JWT Bearer Token：
- Secure; HttpOnly; SameSite=Lax Cookie
- Redis 存储服务端会话上下文
- 支持会话轮换、强制撤销、批量撤销
- session:store 与 session:user_index TTL 原子同步

当前与 JWT 并存作为迁移方案。
"""
import json
import secrets
import time
from typing import Any, Dict, List, Optional, Set

from redis import asyncio as aioredis
from fastapi.responses import Response

from config.enums import RedisInitKeyConfig
from config.security_config import (
    SESSION_ID_BYTES,
    SESSION_IDLE_SECONDS,
    SESSION_ABSOLUTE_SECONDS,
    SESSION_COOKIE_NAME,
)

# ── Lua 脚本：原子续期 session:store + session:user_index ──
_REFRESH_SESSION_SCRIPT = """
local store_key = KEYS[1]
local index_key = KEYS[2]
local ttl = ARGV[1]

local raw = redis.call('GET', store_key)
if not raw then
    return 0
end

-- 续期 session:store
redis.call('EXPIRE', store_key, ttl)

-- 续期 session:user_index
redis.call('EXPIRE', index_key, ttl)

-- 更新 last_active_at
local data = cjson.decode(raw)
data['last_active_at'] = tonumber(ARGV[2])
redis.call('SET', store_key, cjson.encode(data), 'EX', ttl)

return 1
"""

# ── Lua 脚本：原子删除 session 并清理 index ──
_DELETE_SESSION_SCRIPT = """
local store_key = KEYS[1]
local index_key = KEYS[2]
local sid = ARGV[1]

local raw = redis.call('GET', store_key)
if raw then
    redis.call('DEL', store_key)
    redis.call('SREM', index_key, sid)
    return 1
end
return 0
"""

# ── Lua 脚本：原子清理 index 中已过期的 sid ──
_CLEANUP_EXPIRED_SCRIPT = """
local index_key = KEYS[1]
local prefix = ARGV[1]

local members = redis.call('SMEMBERS', index_key)
local deleted = 0
for _, sid in ipairs(members) do
    local store_key = prefix .. sid
    if redis.call('EXISTS', store_key) == 0 then
        redis.call('SREM', index_key, sid)
        deleted = deleted + 1
    end
end
return deleted
"""


def generate_session_id() -> str:
    """生成安全随机会话 ID"""
    return secrets.token_hex(SESSION_ID_BYTES)


async def create_session(
    redis: aioredis.Redis,
    session_id: str,
    user_id: int,
    user_name: str,
    tenant_id: Optional[int] = None,
    dept_id: Optional[int] = None,
    roles: Optional[List[str]] = None,
    permissions: Optional[List[str]] = None,
    login_source: str = 'jk',
    metadata: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    """
    创建服务端会话，返回会话级 AES-256-GCM 密钥（64 位 hex 字符串）。

    将会话上下文（不含敏感凭据）存入 Redis。密钥随会话生命周期存储，
    登出/过期即废；忽略返回值的调用方行为不变。

    Args:
        redis: Redis 连接
        session_id: 会话 ID
        user_id: 用户 ID
        user_name: 用户名
        tenant_id: 租户 ID
        dept_id: 部门 ID
        roles: 角色列表
        permissions: 权限列表
        login_source: 登录来源
        metadata: 额外元数据

    Returns:
        会话加密密钥 hex 字符串
    """
    now = int(time.time())
    enc_key = secrets.token_hex(32)  # 256 位会话加密密钥
    session_data = {
        'user_id': user_id,
        'user_name': user_name,
        'tenant_id': tenant_id,
        'dept_id': dept_id,
        'roles': roles or [],
        'permissions': permissions or [],
        'login_source': login_source,
        'created_at': now,
        'last_active_at': now,
        'metadata': metadata or {},
        'enc_key': enc_key,
    }

    key = f'{RedisInitKeyConfig.SESSION_STORE.key}:{session_id}'
    await redis.set(key, json.dumps(session_data), ex=SESSION_ABSOLUTE_SECONDS)

    # 维护用户→会话索引（用于批量撤销）
    index_key = f'{RedisInitKeyConfig.SESSION_USER_INDEX.key}:{user_id}'
    await redis.sadd(index_key, session_id)
    await redis.expire(index_key, SESSION_ABSOLUTE_SECONDS)

    return enc_key


async def refresh_session(redis: aioredis.Redis, session_id: str) -> bool:
    """
    刷新会话活跃时间（原子续期 session:store + user_index）。

    使用 Lua 脚本保证两个 key 的 TTL 同步更新，防止：
    - session:store 续期了但 user_index 过期
    - user_index 遗留失效 sid
    """
    key = f'{RedisInitKeyConfig.SESSION_STORE.key}:{session_id}'
    raw = await redis.get(key)
    if not raw:
        return False

    try:
        data = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return False

    user_id = data.get('user_id')
    index_key = f'{RedisInitKeyConfig.SESSION_USER_INDEX.key}:{user_id}' if user_id else ''

    try:
        result = await redis.eval(
            _REFRESH_SESSION_SCRIPT, 2,
            key, index_key,
            str(SESSION_ABSOLUTE_SECONDS),
            str(int(time.time())),
        )
        return bool(result)
    except Exception:
        # fakeredis 回退
        await redis.set(key, json.dumps(data), ex=SESSION_ABSOLUTE_SECONDS)
        if index_key:
            await redis.expire(index_key, SESSION_ABSOLUTE_SECONDS)
        return True


async def get_session(redis: aioredis.Redis, session_id: str) -> Optional[dict]:
    """
    获取会话数据，同时刷新活跃时间。

    Returns:
        会话数据 dict 或 None
    """
    key = f'{RedisInitKeyConfig.SESSION_STORE.key}:{session_id}'
    raw = await redis.get(key)
    if not raw:
        return None

    try:
        data = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return None

    # 检查空闲超时
    last_active = data.get('last_active_at', 0)
    if int(time.time()) - last_active > SESSION_IDLE_SECONDS:
        await delete_session(redis, session_id)
        return None

    # 刷新活跃时间
    data['last_active_at'] = int(time.time())
    await redis.set(key, json.dumps(data), ex=SESSION_ABSOLUTE_SECONDS)
    # 同步续期 user_index
    user_id = data.get('user_id')
    if user_id:
        index_key = f'{RedisInitKeyConfig.SESSION_USER_INDEX.key}:{user_id}'
        await redis.expire(index_key, SESSION_ABSOLUTE_SECONDS)

    return data


async def delete_session(redis: aioredis.Redis, session_id: str):
    """原子删除会话并清理用户索引"""
    key = f'{RedisInitKeyConfig.SESSION_STORE.key}:{session_id}'
    raw = await redis.get(key)
    user_id = None
    if raw:
        try:
            data = json.loads(raw)
            user_id = data.get('user_id')
        except (json.JSONDecodeError, TypeError):
            pass

    index_key = f'{RedisInitKeyConfig.SESSION_USER_INDEX.key}:{user_id}' if user_id else ''

    try:
        await redis.eval(_DELETE_SESSION_SCRIPT, 2, key, index_key, session_id)
    except Exception:
        await redis.delete(key)
        if index_key:
            await redis.srem(index_key, session_id)


async def revoke_all_user_sessions(redis: aioredis.Redis, user_id: int) -> int:
    """
    撤销指定用户的所有会话（先清理过期 sid，再批量删除）。

    用于：修改密码、禁用账号、管理员强制下线等场景。

    Returns:
        撤销的会话数量
    """
    index_key = f'{RedisInitKeyConfig.SESSION_USER_INDEX.key}:{user_id}'

    # 先清理 index 中已过期的 sid
    try:
        await redis.eval(
            _CLEANUP_EXPIRED_SCRIPT, 1, index_key,
            f'{RedisInitKeyConfig.SESSION_STORE.key}:',
        )
    except Exception:
        pass

    session_ids: Set[str] = await redis.smembers(index_key)

    count = 0
    for sid in session_ids:
        sid_str = sid.decode('utf-8') if isinstance(sid, bytes) else str(sid)
        key = f'{RedisInitKeyConfig.SESSION_STORE.key}:{sid_str}'
        await redis.delete(key)
        count += 1

    await redis.delete(index_key)
    return count


async def rotate_session(
    redis: aioredis.Redis,
    old_session_id: str,
) -> Optional[str]:
    """
    轮换会话 ID（登录后、权限提升后调用）。

    创建新会话 ID，复制旧会话数据，删除旧会话。

    Returns:
        新会话 ID，如果旧会话不存在返回 None
    """
    old_data = await get_session(redis, old_session_id)
    if not old_data:
        return None

    new_session_id = generate_session_id()
    await create_session(
        redis=redis,
        session_id=new_session_id,
        user_id=old_data['user_id'],
        user_name=old_data.get('user_name', ''),
        tenant_id=old_data.get('tenant_id'),
        dept_id=old_data.get('dept_id'),
        roles=old_data.get('roles', []),
        permissions=old_data.get('permissions', []),
        login_source=old_data.get('login_source', 'jk'),
        metadata=old_data.get('metadata', {}),
    )

    # 删除旧会话（不删索引，新会话已加入索引）
    old_key = f'{RedisInitKeyConfig.SESSION_STORE.key}:{old_session_id}'
    await redis.delete(old_key)

    return new_session_id


def set_session_cookie(response: Response, session_id: str, max_age: int = SESSION_ABSOLUTE_SECONDS):
    """
    在响应中设置安全的会话 Cookie。

    Cookie 属性：
    - __Host-dash_session: 会话 ID
    - Secure: 仅 HTTPS 传输
    - HttpOnly: JavaScript 不可访问
    - SameSite=Lax: 防御 CSRF
    - Path=/: 全站可用
    """
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_id,
        max_age=max_age,
        secure=True,
        httponly=True,
        samesite='lax',
        path='/',
    )


def delete_session_cookie(response: Response):
    """从响应中删除会话 Cookie"""
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path='/',
        secure=True,
        httponly=True,
        samesite='lax',
    )
