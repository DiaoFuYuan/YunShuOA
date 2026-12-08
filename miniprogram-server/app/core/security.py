import hashlib
import logging
import os
import secrets
import time
from datetime import datetime, timedelta
from typing import Any, Optional, Union

from fastapi import HTTPException
from jose import jwt
from jose.exceptions import ExpiredSignatureError, JWTError
from redis import asyncio as aioredis

# 配置建议从环境变量读取，这里先设置默认值
_raw_secret = os.getenv("JWT_SECRET_KEY") or os.getenv("SECRET_KEY")
if not _raw_secret:
    database_url = (os.getenv("DATABASE_URL") or "").strip()
    if database_url:
        _raw_secret = hashlib.sha256(f"jwt:{database_url}".encode("utf-8")).hexdigest()
    else:
        _raw_secret = secrets.token_urlsafe(32)

SECRET_KEY = _raw_secret
ALGORITHM = "HS256"
# 安全：access token 短有效期（默认 15 分钟），refresh token 长有效期（7 天）
# access token 泄露风险窗口最小化；refresh token 轮换 + 绑定用户/设备
ACCESS_TOKEN_EXPIRE_MINUTES = int(
    os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES") or 15
)
REFRESH_TOKEN_EXPIRE_DAYS = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS") or 7)

# JTI 黑名单前缀（Redis），用于即时吊销 access token
JTI_BLACKLIST_PREFIX = "wxapp:jti_blacklist:"


def create_access_token(
    subject: Union[str, Any], expires_delta: Optional[timedelta] = None
) -> tuple[str, str]:
    """
    签发 access token，返回 (token, jti)
    - jti: JWT ID，用于接入 Redis 黑名单实现即时吊销
    """
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    jti = secrets.token_hex(16)
    to_encode = {
        "exp": expire,
        "sub": str(subject),
        "type": "access",
        "jti": jti,
        "iat": datetime.utcnow(),
    }
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt, jti


def create_refresh_token() -> str:
    """生成一个长随机串作为 refresh_token"""
    return secrets.token_urlsafe(64)


def hash_token(token: str) -> str:
    """对 token 进行 sha256 哈希存储"""
    return hashlib.sha256(token.encode()).hexdigest()


# Redis 配置
LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"
REDIS_URL = os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL


async def check_rate_limit(
    key_prefix: str, identifier: str, limit: int = 5, window: int = 60
):
    """
    通用限流检查 (Redis 实现)
    - key_prefix: 功能前缀 (如 'login', 'refresh')
    - identifier: 唯一标识 (IP, user_id, device_id 等)
    - limit: 窗口期内允许的最大请求数
    - window: 窗口期时长 (秒)
    """
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        key = f"rate_limit:{key_prefix}:{identifier}"

        current = await redis.get(key)
        if current and int(current) >= limit:
            raise HTTPException(
                status_code=429, detail="Too many requests. Please try again later."
            )

        if not current:
            await redis.set(key, 1, ex=window)
        else:
            await redis.incr(key)
    except HTTPException:
        raise
    except Exception as e:
        # 如果 Redis 出错，为了不影响业务可用性，默认放行并打印日志
        logging.getLogger(__name__).warning("Rate limit check failed: %s", e)
    finally:
        if redis:
            await redis.close()


def verify_token(token: str) -> dict:
    """
    校验 JWT 令牌
    - 如果令牌无效（签名错误、格式错误），抛出 403 HTTPException
    - 如果令牌过期，抛出 401 HTTPException (让前端触发 refresh)
    """
    try:
        decoded_token = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return decoded_token
    except ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except JWTError:
        raise HTTPException(status_code=403, detail="Invalid token")
    except Exception:
        raise HTTPException(status_code=403, detail="Invalid token")


async def is_token_blacklisted(jti: str) -> bool:
    """检查 jti 是否在 Redis 黑名单中（即时吊销）"""
    if not jti:
        return False
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        key = f"{JTI_BLACKLIST_PREFIX}{jti}"
        return bool(await redis.exists(key))
    except Exception:
        return False
    finally:
        if redis:
            await redis.close()


async def get_blacklist_reason(jti: str) -> str | None:
    """获取 JTI 黑名单原因，未列入则返回 None

    WHY: 区分不同的吊销场景（新登录踢下线 / 管理员强制下线 / 主动登出），
         前端根据原因展示不同的用户提示。
    """
    if not jti:
        return None
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        key = f"{JTI_BLACKLIST_PREFIX}{jti}"
        value = await redis.get(key)
        return value if value else None
    except Exception:
        return None
    finally:
        if redis:
            await redis.close()


async def add_token_to_blacklist(
    jti: str, reason: str = "revoked", ttl_seconds: int = 900
) -> None:
    """将 access token 的 jti 加入 Redis 黑名单，实现即时吊销

    TTL 设置为 access token 剩余有效时间，到期自动清理。

    reason 用于区分吊销场景：
    - "kicked_by_new_login": 新设备登录导致旧会话失效
    - "force_logout": 管理员强制下线
    - "logout": 用户主动登出
    - "refreshed": token 刷新轮换
    - "revoked": 通用吊销（默认）
    """
    if not jti:
        return
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        key = f"{JTI_BLACKLIST_PREFIX}{jti}"
        await redis.set(key, reason, ex=ttl_seconds)
        logging.getLogger(__name__).info(
            "jti_blacklisted jti=%s reason=%s", jti[:12], reason
        )
    except Exception as e:
        logging.getLogger(__name__).warning(
            "jti_blacklist_failed jti=%s reason=%s error=%s", jti[:12], reason, e
        )
    finally:
        if redis:
            await redis.close()


# Dash-FastAPI-Admin 的 JWT 密钥（仅 files_router 用于接受 Dash 管理端 token）
DASH_JWT_SECRET_KEY = os.getenv("DASH_JWT_SECRET_KEY") or ""


def verify_token_multi(token: str) -> dict:
    """
    双密钥 JWT 验证（files_router 专用）：
    1. 先用 Functions_web 自己的密钥验证（小程序 token）
    2. 失败再用 Dash 的密钥验证（Dash 管理端 token）
    - 两个系统各自签发 token，互不干扰
    - 都失败则抛出 HTTPException
    """
    # 优先用 Functions_web 自己的密钥
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except (ExpiredSignatureError, JWTError, Exception):
        pass

    # 备选：用 Dash 的密钥
    if DASH_JWT_SECRET_KEY:
        try:
            return jwt.decode(token, DASH_JWT_SECRET_KEY, algorithms=[ALGORITHM])
        except ExpiredSignatureError:
            raise HTTPException(status_code=401, detail="Token expired")
        except (JWTError, Exception):
            pass

    raise HTTPException(status_code=403, detail="Invalid token")
