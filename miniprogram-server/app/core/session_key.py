"""会话级传输加密密钥（AES-256-GCM）。

设计要点：
- 密钥 32 字节，由 secrets.token_hex(32) 生成，随登录响应下发
- 以 JWT 的 jti 为键存 Redis：`wxapp:enc:{jti}`
  WHY 用 jti 而非 user_id：同一账号多终端各自持有独立密钥，互不影响
- TTL 与 access token 一致，登出/被踢/吊销时立即删除
- Redis 不可用时返回 None，中间件自动回退旧路径（不阻塞登录）

性能：客户端懒创建并复用（进程内单例，redis-py 自带连接池）。
WHY 懒创建：gunicorn --preload 下若在 master 进程建连接，fork 后会被
多个 worker 共享同一 socket（与数据库连接池同类问题），必须在 worker 内首次使用时创建。
"""
import os
import secrets
from urllib.parse import urlparse

from redis import asyncio as aioredis

LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"
SESSION_ENC_PREFIX = "wxapp:enc:"

_HEX_LEN = 64  # 32 字节的 hex 长度

_client: "aioredis.Redis | None" = None


def _redis_url() -> str:
    """与 auth_service 保持一致的 Redis 地址解析（仅允许本机，防误配外网实例）"""
    url = os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL
    try:
        host = urlparse(url).hostname
    except Exception:
        return LOCAL_REDIS_FALLBACK_URL
    if host in {"localhost", "127.0.0.1", "::1"}:
        return url
    return LOCAL_REDIS_FALLBACK_URL


def _get_client() -> "aioredis.Redis":
    """进程内单例客户端（在 worker 进程内首次使用时创建）"""
    global _client
    if _client is None:
        _client = aioredis.from_url(_redis_url(), encoding="utf8", decode_responses=True)
    return _client


def _ttl_seconds() -> int:
    """密钥有效期与 access token 相同"""
    explicit = os.getenv("SESSION_INFO_TTL_SECONDS")
    if explicit:
        try:
            return int(explicit)
        except ValueError:
            pass
    minutes = os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES") or 15
    try:
        return int(minutes) * 60
    except ValueError:
        return 15 * 60


async def create_session_key(jti: str) -> str:
    """为一次登录会话生成并写入密钥，返回 hex（失败返回空串表示未启用）"""
    if not jti:
        return ""
    key_hex = secrets.token_hex(32)
    try:
        await _get_client().set(f"{SESSION_ENC_PREFIX}{jti}", key_hex, ex=_ttl_seconds())
    except Exception:
        return ""
    return key_hex


async def get_session_key(jti: str) -> bytes | None:
    """读取会话密钥；不存在/格式非法/Redis 异常均返回 None（调用方回退旧路径）"""
    if not jti:
        return None
    try:
        val = await _get_client().get(f"{SESSION_ENC_PREFIX}{jti}")
    except Exception:
        return None
    if not val or len(val) != _HEX_LEN:
        return None
    try:
        return bytes.fromhex(val)
    except ValueError:
        return None


async def delete_session_key(jti: str) -> None:
    """登出/被踢/吊销时清理（幂等，失败不抛）"""
    if not jti:
        return
    try:
        await _get_client().delete(f"{SESSION_ENC_PREFIX}{jti}")
    except Exception:
        pass
