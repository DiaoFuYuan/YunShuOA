import asyncio
import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timedelta
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import httpx
from Crypto.Cipher import AES as _AES
from fastapi import Depends, Header, HTTPException, Request, UploadFile
from redis import asyncio as aioredis
from sqlalchemy import bindparam, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..core.database import SharedSessionLocal as SessionLocal, get_shared_db as get_db
from ..core.session_key import create_session_key, delete_session_key
from ..core.security import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    REFRESH_TOKEN_EXPIRE_DAYS,
    add_token_to_blacklist,
    check_rate_limit,
    create_access_token,
    create_refresh_token,
    get_blacklist_reason,
    hash_token,
    is_token_blacklisted,
    verify_token,
)
from ..models.user import User
from ..models.user_session import UserSession
from ..schemas.auth import (
    AuthResponse,
    ChangePasswordRequest,
    PhoneCodeLoginRequest,
    PhoneLoginRequest,
    SendSmsRequest,
    SysUserInfo,
    SysUserListResponse,
    TokenRefreshRequest,
    UpdateProfileRequest,
    UserProfile,
    WeChatLoginRequest,
    WeChatPhoneLoginRequest,
)
from ..services.VerifyCode_service import send_verify_code

TOKEN_EXPIRES_DAYS = 7
LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"
REDIS_URL = os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL
ONLINE_USER_KEY = "wxapp:online_users"
ONLINE_INFO_PREFIX = "wxapp:online_info:"
ONLINE_THRESHOLD_SECONDS = 300
SESSION_INFO_TTL_SECONDS = int(
    os.getenv("SESSION_INFO_TTL_SECONDS") or (ACCESS_TOKEN_EXPIRE_MINUTES * 60)
)
VERIFY_CODE_PREFIX = "wxapp:verify_code:"
logger = logging.getLogger(__name__)


def _resolve_aes_key() -> bytes:
    raw = os.getenv("AES_SECRET_KEY")
    if not raw:
        raise RuntimeError("AES_SECRET_KEY is not set in environment/.env")
    value = raw.strip().strip("'").strip('"')
    try:
        key = bytes.fromhex(value)
    except ValueError:
        key = hashlib.sha256(value.encode("utf-8")).digest()
    if len(key) < 32:
        key = hashlib.sha256(key).digest()
    return key[:32]


def _resolve_signature_secret() -> bytes:
    raw = os.getenv("SIGNATURE_SECRET_KEY")
    if not raw:
        raise RuntimeError("SIGNATURE_SECRET_KEY is not set in environment/.env")
    return raw.strip().strip("'").strip('"').encode("utf-8")


_PASSWORD_KEY_MATERIAL = _resolve_aes_key()
_NONCE_SECRET = _resolve_signature_secret()  # 已废弃：由 Challenge-Response 替代
NONCE_PREFIX = "wxapp:login_nonce:"
NONCE_TTL_SECONDS = 300
NONCE_TIMESTAMP_WINDOW_SECONDS = 300

# ── Challenge-Response 机制常量（替代前端固定 SIGNATURE_SECRET_KEY）──
# WHY: 前端反编译后可拿到固定密钥伪造签名。改用服务端下发一次性挑战，
#       客户端带回 challenge_id+nonce，服务端校验一次性消费+时效。
CHALLENGE_PREFIX = "wxapp:challenge:"
CHALLENGE_TTL_SECONDS = 120  # 挑战有效期 2 分钟
# 每个 IP 每窗口最多获取挑战次数（防止刷挑战耗尽 Redis）
CHALLENGE_IP_LIMIT = 30
CHALLENGE_IP_WINDOW = 60

# ── JTI 会话管理 ──
# WHY: 用 JTI 键替代 token_id 比对，每个 access token 拥有独立的 Redis 会话键。
#      新登录时通过黑名单旧 JTI 实现单会话强制，消除 token_id 覆盖导致的竞态。
SESSION_PREFIX = "wxapp:session:"           # JTI → 会话信息（鉴权校验用）
USER_ACTIVE_JTI = "wxapp:user_active_jti:"  # user_id → 当前活跃 JTI（单会话追踪）
# 登录冷却期：防止被踢设备自动重登导致乒乓循环
LOGIN_COOLDOWN_PREFIX = "wxapp:login_cooldown:"
LOGIN_COOLDOWN_SECONDS = 10  # 被踢后10秒内不允许重新登录

# 401 详情消息映射（根据黑名单原因返回用户可读的提示）
_JTI_REVOKE_REASON_MESSAGES: dict[str, str] = {
    "kicked_by_new_login": "您的账号已在其他设备登录，当前会话已失效，请重新登录",
    "force_logout": "您的账号已被管理员强制下线",
    "logout": "您已退出登录",
    "refreshed": "会话已刷新，请使用新令牌",
    "password_changed": "密码已修改，请重新登录",
    "revoked": "令牌已失效，请重新登录",
}

# ---- 登录失败限流（IP + 手机号 双维度，只在失败时计数）----
# WHY: 旧实现里 check_login_ip_rate_limit 每收到一个请求就先给失败计数 +1，
#       密码校验失败时 increment_login_failure 再 +1，等于「输错 1 次算 2 次」，
#       阈值 10 时输错 5 次就会被封；并且封禁键只按公网 IP 计算，
#       移动网络 CGNAT 下出口 IP 共享且频繁变化，别人输错也会把自己一起封掉，
#       于是出现「密码正确却提示 Too many login attempts，再点一次又成功」
#       （重试落到了另一个出口 IP，计数为 0）。
LOGIN_IP_FAILURE_PREFIX = "wxapp:login_ip_failure:"
LOGIN_IP_BLOCK_PREFIX = "wxapp:login_ip_block:"
IP_FAILURE_THRESHOLD = 60          # 同一 IP 窗口内失败次数上限（防批量撞库）
IP_FAILURE_WINDOW_SECONDS = 300    # 失败计数窗口（秒）
IP_BLOCK_DURATION_SECONDS = 300    # 封禁时长（秒）

LOGIN_PHONE_FAILURE_PREFIX = "wxapp:login_phone_failure:"
LOGIN_PHONE_BLOCK_PREFIX = "wxapp:login_phone_block:"
PHONE_FAILURE_THRESHOLD = 10        # 同一账号窗口内失败次数上限
PHONE_FAILURE_WINDOW_SECONDS = 600  # 失败计数窗口（秒）
PHONE_BLOCK_DURATION_SECONDS = 300  # 封禁时长（秒）

# 原子自增失败计数：首次写入设置窗口过期；达到阈值则写封禁键并清零计数
_LOGIN_FAILURE_LUA = """
local count = redis.call('INCR', KEYS[1])
if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[2])
end
if count >= tonumber(ARGV[1]) then
    redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
    redis.call('DEL', KEYS[1])
end
return count
"""

try:
    APP_ZONE = ZoneInfo(os.getenv("APP_TIMEZONE") or "Asia/Shanghai")
except Exception:
    APP_ZONE = ZoneInfo("Asia/Shanghai")

BACKEND_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..")
)
AVATAR_STORAGE_DIR = os.path.join(
    BACKEND_ROOT, "df_admin", "upload_path", "avatar"
)
AVATAR_URL_PREFIX = "/data/avatar"


def now_local_naive() -> datetime:
    return datetime.now(tz=APP_ZONE).replace(tzinfo=None)


def name_to_pinyin(value: str | None) -> str | None:
    if not value:
        return None
    normalized = "".join(value.split())
    if not normalized:
        return None
    try:
        from pypinyin import lazy_pinyin
    except Exception:
        return None
    parts = lazy_pinyin(normalized, errors="default")
    result = "".join(parts).strip().upper()
    return result or None


def default_avatar_url(sex: str | None) -> str:
    if (sex or "").strip() == "1":
        return "/data/avator/woman.png"
    return "/data/avator/man.jpeg"


def normalize_avatar_url(avatar_url: str | None, sex: str | None) -> str:
    cleaned = (avatar_url or "").strip()
    if cleaned.startswith("/avatar/"):
        cleaned = f"{AVATAR_URL_PREFIX}/{cleaned.removeprefix('/avatar/')}"
    return cleaned or default_avatar_url(sex)


def build_user_profile(user: User) -> UserProfile:
    base = UserProfile.model_validate(user)
    pinyin_value = base.name_pinyin or name_to_pinyin(base.real_name)
    avatar_url = normalize_avatar_url(base.avatar_url, base.sex)
    return base.model_copy(
        update={"name_pinyin": pinyin_value, "avatar_url": avatar_url}
    )


def build_sys_user_info(user: User) -> SysUserInfo:
    base = SysUserInfo.model_validate(user)
    pinyin_value = base.name_pinyin or name_to_pinyin(base.real_name)
    avatar_url = normalize_avatar_url(base.avatar_url, base.sex)
    return base.model_copy(
        update={"name_pinyin": pinyin_value, "avatar_url": avatar_url}
    )


def decrypt_password(encrypted: str) -> str:
    try:
        raw = base64.urlsafe_b64decode(encrypted.encode("ascii"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid encrypted password encoding")
    if len(raw) < 28:
        raise HTTPException(status_code=400, detail="Invalid encrypted password")
    nonce = raw[:12]
    tag = raw[-16:]
    ciphertext = raw[12:-16]
    cipher = _AES.new(_PASSWORD_KEY_MATERIAL, _AES.MODE_GCM, nonce=nonce)
    try:
        plaintext = cipher.decrypt_and_verify(ciphertext, tag)
    except Exception:
        raise HTTPException(status_code=400, detail="Password decryption failed")
    return plaintext.decode("utf-8")


def compute_nonce_signature(method: str, path: str, nonce: str, timestamp: str) -> str:
    message = f"{method.upper()}|{path}|{nonce}|{timestamp}"
    return hmac.new(_NONCE_SECRET, message.encode("utf-8"), hashlib.sha256).hexdigest()


async def verify_login_nonce_signature(request: Request) -> None:
    nonce = request.headers.get("X-Nonce")
    timestamp = request.headers.get("X-Timestamp")
    signature = request.headers.get("X-Signature")

    if not nonce or not timestamp or not signature:
        raise HTTPException(status_code=403, detail="Missing security headers")

    try:
        ts = int(timestamp)
    except (ValueError, TypeError):
        raise HTTPException(status_code=403, detail="Invalid timestamp")

    now_ts = time.time()
    diff = abs(now_ts - ts / 1000.0)
    if diff > NONCE_TIMESTAMP_WINDOW_SECONDS:
        raise HTTPException(status_code=403, detail="Timestamp out of range")

    path = request.url.path or "/"
    expected = compute_nonce_signature(request.method, path, nonce, timestamp)
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(status_code=403, detail="Invalid signature")

    redis = await _get_redis()
    if redis:
        nonce_key = f"{NONCE_PREFIX}{nonce}"
        try:
            exists = await redis.get(nonce_key)
            if exists:
                await redis.close()
                raise HTTPException(status_code=403, detail="Nonce already used")
            await redis.set(nonce_key, "1", ex=NONCE_TTL_SECONDS)
            await redis.close()
        except HTTPException:
            await redis.close()
            raise
        except Exception:
            pass


async def _get_redis():
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        return redis
    except Exception:
        return None


# ═══════════════════════════════════════════════════════════════
# RSA 公钥加密管理（替代前端固定 AES Key/IV）
# WHY: 前端固定 AES Key 反编译后可伪造密码。改用 RSA-OAEP-256 非对称加密，
#       服务端持有私钥（不泄露），客户端从 /auth/public-key 获取公钥加密密码。
# ═══════════════════════════════════════════════════════════════

# RSA 密钥缓存（模块级，避免频繁读取文件/PEM解析）
_rsa_private_key = None
_rsa_public_key_pem = None
_rsa_kid = None
_rsa_key_expires_at = None

# 密钥轮换周期（天），到期后自动生成新密钥对（旧密钥仍可解密）
RSA_KEY_ROTATION_DAYS = int(os.getenv("RSA_KEY_ROTATION_DAYS") or "30")


def _load_or_generate_rsa_keys():
    """加载或生成 RSA 密钥对

    优先级：
    1. 从环境变量 RSA_PRIVATE_KEY_PEM 加载私钥
    2. 从文件 backend/keys/rsa_private.pem 加载
    3. 自动生成 2048 位 RSA 密钥对
    """
    global _rsa_private_key, _rsa_public_key_pem, _rsa_kid, _rsa_key_expires_at

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.backends import default_backend

    private_pem = os.getenv("RSA_PRIVATE_KEY_PEM") or ""

    if not private_pem:
        # 尝试从文件加载
        key_dir = os.path.join(BACKEND_ROOT, "keys")
        key_file = os.path.join(key_dir, "rsa_private.pem")
        if os.path.isfile(key_file):
            with open(key_file, "rb") as f:
                private_pem = f.read().decode("utf-8")

    if private_pem:
        try:
            _rsa_private_key = serialization.load_pem_private_key(
                private_pem.encode("utf-8"),
                password=None,
                backend=default_backend(),
            )
            logger.info("RSA 私钥已从配置加载")
        except Exception as e:
            logger.error("RSA 私钥加载失败: %s，将自动生成新密钥", e)
            private_pem = ""

    if not private_pem:
        logger.warning("未配置 RSA 私钥，自动生成 2048 位密钥对（生产环境建议手动配置并轮换）")
        _rsa_private_key = rsa.generate_private_key(
            public_exponent=65537,
            key_size=2048,
            backend=default_backend(),
        )

    # 序列化公钥为 PEM
    public_key = _rsa_private_key.public_key()
    _rsa_public_key_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")

    # 生成 kid：基于公钥 SHA256 指纹
    pub_der = public_key.public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    _rsa_kid = f"rsa-{hashlib.sha256(pub_der).hexdigest()[:16]}"

    _rsa_key_expires_at = datetime.utcnow() + timedelta(days=RSA_KEY_ROTATION_DAYS)
    logger.info("RSA 密钥对已就绪 kid=%s", _rsa_kid)


# 模块加载时初始化密钥
try:
    _load_or_generate_rsa_keys()
except Exception as e:
    logger.error("RSA 密钥初始化失败: %s", e)
    _rsa_private_key = None
    _rsa_public_key_pem = None
    _rsa_kid = None


def get_public_key_info() -> dict:
    """返回当前活跃的 RSA 公钥信息

    返回: {kid, public_key, alg, expires_at}
    - public_key 为标准 PEM 格式：-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----
    """
    if not _rsa_public_key_pem or not _rsa_kid:
        raise HTTPException(status_code=500, detail="RSA keys not available")
    # 确保 PEM 格式：首尾换行 + 去掉末行多余的换行
    pem = _rsa_public_key_pem.strip()
    if not pem.startswith("-----BEGIN PUBLIC KEY-----"):
        pem = f"-----BEGIN PUBLIC KEY-----\n{pem}"
    if not pem.endswith("-----END PUBLIC KEY-----"):
        pem = f"{pem}\n-----END PUBLIC KEY-----"
    return {
        "kid": _rsa_kid,
        "public_key": pem,
        "alg": "RSA-PKCS1-v1_5",  # 与前端 jsencrypt 默认 padding 一致
        "expires_at": _rsa_key_expires_at.strftime("%Y-%m-%dT%H:%M:%SZ")
        if _rsa_key_expires_at
        else None,
    }


def rsa_decrypt_password(password_cipher: str, kid: str | None = None) -> str:
    """使用 RSA 私钥解密密码

    padding 使用 PKCS#1 v1.5，与前端 jsencrypt 默认加密方式一致。
    WHY: 微信小程序端 jsencrypt 只支持 PKCS#1 v1.5，不支持 OAEP。

    参数:
    - password_cipher: Base64 编码的 RSA 密文（jsencrypt 使用标准 Base64，非 URL Safe）
    - kid: 密钥ID（用于校验前端公钥与服务端私钥是否是同一对）

    返回: 解密后的明文密码
    """
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.backends import default_backend

    if not _rsa_private_key:
        raise HTTPException(status_code=500, detail="RSA private key not available")

    # 校验 kid 一致性：确认前端使用的公钥与服务端当前私钥是同一对
    # 当前只有一对密钥，kid 不匹配说明前端缓存了旧公钥需要刷新
    if kid and _rsa_kid and kid != _rsa_kid:
        raise HTTPException(
            status_code=400,
            detail="Public key expired or rotated, please refresh public-key",
        )

    try:
        # jsencrypt 输出标准 Base64（非 URL Safe），同时兼容 URL Safe 编码
        s = (password_cipher or "").strip()
        # 先尝试标准 Base64（jsencrypt 默认输出格式）
        try:
            s_padded = s + ("=" * (-len(s) % 4))
            ciphertext = base64.b64decode(s_padded.encode("ascii"))
        except Exception:
            # 兼容 URL Safe Base64
            ciphertext = base64.urlsafe_b64decode(s_padded.encode("ascii"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid password cipher encoding")

    try:
        # PKCS#1 v1.5 padding（与 jsencrypt 默认一致）
        plaintext = _rsa_private_key.decrypt(
            ciphertext,
            padding.PKCS1v15(),
        )
        return plaintext.decode("utf-8")
    except Exception:
        raise HTTPException(status_code=400, detail="Password decryption failed")


# ── Challenge-Response 机制：替代前端固定 SIGNATURE_SECRET_KEY ──
# WHY: 前端反编译后可拿到 SIGNATURE_SECRET_KEY 伪造 X-Signature。
#       改为服务端下发一次性挑战（challenge_id + nonce），客户端在敏感操作
#       带回 challenge_id+nonce，后端校验一次性消费、过期时间和 IP 一致性。

async def create_challenge(request: Request) -> dict:
    """生成一次性挑战令牌并存入 Redis

    返回: {challenge_id, nonce, expires_at}
    - challenge_id: UUID4 唯一标识
    - nonce: 32 字符 hex 随机数
    - expires_at: ISO 8601 过期时间
    """
    ip = _extract_client_ip(request)

    # 限制每个 IP 获取挑战的频率，防止滥用
    await check_rate_limit(
        "challenge_ip", ip, limit=CHALLENGE_IP_LIMIT, window=CHALLENGE_IP_WINDOW
    )

    challenge_id = secrets.token_urlsafe(16)
    nonce = secrets.token_hex(16)  # 32 hex chars
    expires_at_dt = datetime.utcnow() + timedelta(seconds=CHALLENGE_TTL_SECONDS)

    redis = await _get_redis()
    if redis:
        try:
            challenge_key = f"{CHALLENGE_PREFIX}{challenge_id}"
            # 存储: nonce|ip|issued_at_timestamp
            challenge_value = f"{nonce}|{ip}|{int(time.time())}"
            await redis.set(challenge_key, challenge_value, ex=CHALLENGE_TTL_SECONDS)
        finally:
            await redis.close()

    return {
        "challenge_id": challenge_id,
        "nonce": nonce,
        "expires_at": expires_at_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


async def consume_challenge(
    challenge_id: str,
    nonce: str,
    request: Request,
) -> bool:
    """校验并消费一次性挑战（Redis 原子操作）

    校验规则：
    1. challenge_id 存在且未过期
    2. nonce 与存储值匹配（防篡改）
    3. 请求 IP 与获取挑战时的 IP 一致（防跨 IP 重放）
    4. 原子性消费（GET + DEL via Lua），防止并发重复消费

    返回 True 表示校验通过，抛出 HTTPException 表示校验失败。
    """
    if not challenge_id or not nonce:
        raise HTTPException(status_code=403, detail="Missing challenge credentials")

    # 防注入：challenge_id 和 nonce 必须是安全的 base64url/hex 字符串
    if not re.match(r'^[A-Za-z0-9_-]+$', challenge_id):
        raise HTTPException(status_code=403, detail="Invalid challenge_id format")
    if not re.match(r'^[a-f0-9]+$', nonce):
        raise HTTPException(status_code=403, detail="Invalid nonce format")

    current_ip = _extract_client_ip(request)

    redis = await _get_redis()
    if not redis:
        # Redis 不可用时，出于安全角度，拒绝请求而非放行
        raise HTTPException(status_code=503, detail="Challenge service unavailable")

    try:
        challenge_key = f"{CHALLENGE_PREFIX}{challenge_id}"

        # Lua 原子操作：GET + DEL，防止并发重复消费
        lua_script = """
        local value = redis.call('GET', KEYS[1])
        if value then
            redis.call('DEL', KEYS[1])
        end
        return value
        """
        stored_value = await redis.eval(lua_script, 1, challenge_key)

        if not stored_value:
            raise HTTPException(
                status_code=403,
                detail="Challenge expired or already used",
            )

        # 解析存储值: nonce|ip|issued_at_timestamp
        parts = str(stored_value).split("|", 2)
        if len(parts) != 3:
            raise HTTPException(status_code=403, detail="Invalid challenge data")

        stored_nonce, stored_ip, issued_at_raw = parts

        # 校验 nonce 一致性（防篡改）
        if not hmac.compare_digest(stored_nonce, nonce):
            raise HTTPException(status_code=403, detail="Challenge nonce mismatch")

        # 校验 IP 一致性（防跨 IP 重放）
        if stored_ip != current_ip:
            logger.warning(
                "challenge_ip_mismatch challenge_id=%s stored_ip=%s request_ip=%s",
                challenge_id[:12],
                stored_ip,
                current_ip,
            )
            raise HTTPException(
                status_code=403,
                detail="Challenge IP mismatch",
            )

        # 校验过期时间（兜底，Redis TTL 已处理大部分）
        try:
            issued_at = int(issued_at_raw)
            if time.time() - issued_at > CHALLENGE_TTL_SECONDS:
                raise HTTPException(
                    status_code=403,
                    detail="Challenge expired",
                )
        except ValueError:
            raise HTTPException(status_code=403, detail="Invalid challenge timestamp")

        return True
    finally:
        await redis.close()


async def _verify_request_challenge(request: Request, payload) -> None:
    """统一的请求安全校验入口：优先使用 Challenge-Response，兼容旧签名方式

    优先级：
    1. 如果请求体包含 challenge_id + nonce，使用 Challenge-Response 校验
    2. 否则回退到旧的 X-Signature 头部校验（过渡期保留，打印废弃警告）

    未来版本将移除旧签名方式。
    """
    challenge_id = getattr(payload, "challenge_id", None)
    nonce = getattr(payload, "nonce", None)

    if challenge_id and nonce:
        # 优先使用 Challenge-Response（推荐）
        await consume_challenge(challenge_id, nonce, request)
        return

    # 回退：旧版 X-Signature 头部校验（过渡期兼容）
    logger.warning(
        "deprecated_signature_used path=%s ip=%s "
        "请前端尽快升级为 Challenge-Response 机制",
        request.url.path,
        _extract_client_ip(request),
    )
    await verify_login_nonce_signature(request)


def _extract_client_ip(request: Request) -> str:
    xff = request.headers.get("X-Forwarded-For")
    if xff:
        ip = xff.split(",")[0].strip()
        if ip:
            return ip
    xri = request.headers.get("X-Real-IP")
    if xri:
        return xri.strip()
    if request.client:
        return request.client.host or "unknown"
    return "unknown"


def _bind_login_phone(request: Request, phone: str | None) -> None:
    """把本次登录的手机号挂到 request.state，供失败计数/清理复用。

    WHY: 失败计数的调用点较多，集中绑定可避免逐处传参遗漏。
    """
    value = (phone or "").strip()
    request.state.login_phone = value or None


def _bound_login_phone(request: Request) -> str | None:
    value = getattr(request.state, "login_phone", None)
    return value if isinstance(value, str) and value else None


async def check_login_rate_limit(request: Request) -> None:
    """登录前的限流校验：只读，不因「本次请求」抬升任何计数。

    命中 IP 或账号封禁时返回 429，并在 detail 中给出剩余等待时间。
    """
    ip = _extract_client_ip(request)
    phone = _bound_login_phone(request)
    redis = await _get_redis()
    if not redis:
        return
    try:
        keys = [f"{LOGIN_IP_BLOCK_PREFIX}{ip}"]
        if phone:
            keys.append(f"{LOGIN_PHONE_BLOCK_PREFIX}{phone}")
        remaining = 0
        for key in keys:
            ttl = await redis.ttl(key)
            if ttl and ttl > remaining:
                remaining = int(ttl)
        if remaining > 0:
            minutes = max(1, (remaining + 59) // 60)
            logger.warning(
                "login_rate_limited ip=%s phone=%s remaining=%ss",
                ip,
                mask_phone(phone) if phone else "-",
                remaining,
            )
            raise HTTPException(
                status_code=429,
                detail=f"登录尝试过于频繁，请 {minutes} 分钟后再试",
                headers={"Retry-After": str(remaining)},
            )
    finally:
        await redis.close()


async def increment_login_failure(request: Request) -> None:
    """仅在密码/验证码校验失败时调用，累计 IP 与账号两个维度的失败次数。"""
    ip = _extract_client_ip(request)
    phone = _bound_login_phone(request)
    redis = await _get_redis()
    if not redis:
        return
    try:
        await redis.eval(
            _LOGIN_FAILURE_LUA,
            2,
            f"{LOGIN_IP_FAILURE_PREFIX}{ip}",
            f"{LOGIN_IP_BLOCK_PREFIX}{ip}",
            IP_FAILURE_THRESHOLD,
            IP_FAILURE_WINDOW_SECONDS,
            IP_BLOCK_DURATION_SECONDS,
        )
        if phone:
            await redis.eval(
                _LOGIN_FAILURE_LUA,
                2,
                f"{LOGIN_PHONE_FAILURE_PREFIX}{phone}",
                f"{LOGIN_PHONE_BLOCK_PREFIX}{phone}",
                PHONE_FAILURE_THRESHOLD,
                PHONE_FAILURE_WINDOW_SECONDS,
                PHONE_BLOCK_DURATION_SECONDS,
            )
    except Exception as exc:  # 限流故障不能影响登录主流程
        logger.warning("increment_login_failure_error err=%s", exc)
    finally:
        await redis.close()


async def reset_login_failure(request: Request) -> None:
    """登录成功后清零失败计数。

    WHY: 只清计数、不清封禁键。旧实现会顺手删掉 block 键，
         并发请求中「后到的失败写入封禁」会被「先到的成功」立刻解除，
         表现为封禁时有时无。
    """
    ip = _extract_client_ip(request)
    phone = _bound_login_phone(request)
    redis = await _get_redis()
    if not redis:
        return
    try:
        await redis.delete(f"{LOGIN_IP_FAILURE_PREFIX}{ip}")
        if phone:
            await redis.delete(f"{LOGIN_PHONE_FAILURE_PREFIX}{phone}")
    finally:
        await redis.close()


async def store_avatar_file(file: UploadFile) -> str:
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="Missing avatar file")
    content_type = (file.content_type or "").lower()
    if not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Invalid avatar type")
    ext = os.path.splitext(file.filename)[1].lower()
    if not ext:
        if content_type == "image/jpeg":
            ext = ".jpg"
        elif content_type == "image/png":
            ext = ".png"
        elif content_type == "image/webp":
            ext = ".webp"
        elif content_type == "image/gif":
            ext = ".gif"
        else:
            raise HTTPException(status_code=400, detail="Unsupported avatar type")
    os.makedirs(AVATAR_STORAGE_DIR, exist_ok=True)
    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(AVATAR_STORAGE_DIR, filename)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty avatar file")
    with open(file_path, "wb") as target:
        target.write(data)
    return f"{AVATAR_URL_PREFIX}/{filename}"


async def update_avatar_upload(
    file: UploadFile, user: User, db: Session
) -> UserProfile:
    avatar_url = await store_avatar_file(file)
    user.avatar_url = avatar_url
    user.updated_at = datetime.utcnow()
    db.add(user)
    db.commit()
    db.refresh(user)
    return build_user_profile(user)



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


async def update_online_status(user: User, request: Request = None, token: str = None, jti: str = None):
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        user_id = user.id
        now = time.time()

        await redis.zadd(ONLINE_USER_KEY, {str(user_id): now})

        # ── 保留 ONLINE_INFO_PREFIX 用于管理后台在线用户统计 ──
        info_key = f"{ONLINE_INFO_PREFIX}{user_id}"

        ipaddr = "127.0.0.1"
        browser = "WeChat"
        os_name = "Unknown"
        if request:
            ipaddr = request.client.host if request.client else "127.0.0.1"
            ua = request.headers.get("user-agent", "")
            if "MicroMessenger" in ua:
                browser = "WeChat"
            elif "Mobile" in ua:
                browser = "Mobile Browser"
            else:
                browser = "PC Browser"

            if "Android" in ua:
                os_name = "Android"
            elif "iPhone" in ua or "iPad" in ua:
                os_name = "iOS"
            elif "Windows" in ua:
                os_name = "Windows"
            elif "Mac" in ua:
                os_name = "MacOS"
            elif "Linux" in ua:
                os_name = "Linux"

        online_info = {
            "token_id": token or f"wxapp_{user_id}",
            "jti": jti,
            "user_name": user.phone or f"User_{user_id}",
            "dept_name": user.department or "小程序用户",
            "ipaddr": ipaddr,
            "login_location": "内网 IP"
            if ipaddr.startswith("127.") or ipaddr.startswith("192.")
            else "未知地点",
            "browser": browser,
            "os": os_name,
            "login_time": (user.login_date or now_local_naive()).strftime(
                "%Y-%m-%d %H:%M:%S"
            ),
        }

        await redis.set(info_key, json.dumps(online_info), ex=SESSION_INFO_TTL_SECONDS)

        # ── 新增：JTI 会话键（用于鉴权校验，替代 token_id 比对）──
        if jti:
            session_key = f"{SESSION_PREFIX}{jti}"
            session_info = {
                "user_id": user_id,
                "jti": jti,
                "login_time": online_info["login_time"],
            }
            await redis.set(session_key, json.dumps(session_info), ex=SESSION_INFO_TTL_SECONDS)
            # 标记用户当前活跃 JTI（用于单会话强制：新登录时踢掉旧 JTI）
            await redis.set(f"{USER_ACTIVE_JTI}{user_id}", jti, ex=SESSION_INFO_TTL_SECONDS)

        await redis.close()
    except Exception:
        return


async def remove_online_status(user_id: int):
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        await redis.zrem(ONLINE_USER_KEY, str(user_id))
        await redis.delete(f"{ONLINE_INFO_PREFIX}{user_id}")
        # ── 清理 JTI 会话相关键 ──
        active_jti = await redis.get(f"{USER_ACTIVE_JTI}{user_id}")
        if active_jti:
            await redis.delete(f"{SESSION_PREFIX}{active_jti}")
        await redis.delete(f"{USER_ACTIVE_JTI}{user_id}")
        await redis.close()
    except Exception:
        return


async def revoke_all_user_sessions(db: Session, user_id: int, reason: str = "security") -> None:
    """吊销用户所有有效会话（密码重置/账号禁用/安全事件时调用）

    WHY: 密码被改或账号被禁用后，旧的 refresh token 和 access token 必须立即失效。
    """
    # ── 安全：黑名单化用户当前活跃 JTI，实现即时吊销 ──
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        active_jti = await redis.get(f"{USER_ACTIVE_JTI}{user_id}")
        if active_jti:
            # 根据原因选择合适的 blacklist reason
            blacklist_reason = (
                "password_changed" if reason == "password_changed"
                else "force_logout"
            )
            await add_token_to_blacklist(active_jti, reason=blacklist_reason)
            await redis.delete(f"{SESSION_PREFIX}{active_jti}")
            await delete_session_key(active_jti)
        await redis.delete(f"{USER_ACTIVE_JTI}{user_id}")
        await redis.close()
    except Exception as exc:
        logger.warning(
            "revoke_sessions_jti_cleanup_failed user_id=%s error=%s", user_id, exc
        )

    now = datetime.utcnow()
    db.query(UserSession).filter(
        UserSession.user_id == user_id,
        UserSession.revoked.is_(False),
    ).update(
        {"revoked": True, "revoked_at": now, "revoked_reason": reason},
        synchronize_session=False,
    )
    db.commit()
    logger.info(
        "sessions_revoked user_id=%s reason=%s", user_id, reason
    )


def parse_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2:
        return None
    scheme, token = parts[0].strip(), parts[1].strip()
    if scheme.lower() != "bearer" or not token:
        return None
    return token


def token_fingerprint(token: str | None) -> str:
    if not token:
        return "-"
    return hashlib.sha256(token.encode("utf-8")).hexdigest()[:12]


async def kick_previous_session(user_id: int, new_jti: str, request: Request = None) -> None:
    """将用户之前的活跃 JTI 加入黑名单，实现单会话强制

    WHY: 同一账号只允许一个活跃会话。新登录/刷新时，将旧 JTI 即时加入黑名单，
         旧会话的下次请求在 JTI 黑名单检查阶段被拒绝，并显示"已在其他设备登录"提示。

    流程：
    1. 读取 USER_ACTIVE_JTI:{user_id} 获取当前活跃 JTI
    2. 如果存在且不等于新 JTI，将其加入黑名单（reason="kicked_by_new_login"）
    3. 删除旧 JTI 的会话键 SESSION_PREFIX:{old_jti}
    4. 设置登录冷却期，防止被踢设备自动重登导致乒乓循环
    """
    redis = await _get_redis()
    if not redis:
        return
    try:
        old_jti = await redis.get(f"{USER_ACTIVE_JTI}{user_id}")
        if old_jti and old_jti != new_jti:
            await add_token_to_blacklist(old_jti, reason="kicked_by_new_login")
            await redis.delete(f"{SESSION_PREFIX}{old_jti}")
            await delete_session_key(old_jti)
            # ── 设置登录冷却期，防止乒乓循环 ──
            # 被踢设备的前端收到401后会自动调用login，如果不加冷却期，
            # 会立即创建新会话并踢掉当前设备，形成无限循环。
            cooldown_key = f"{LOGIN_COOLDOWN_PREFIX}{user_id}"
            await redis.set(cooldown_key, old_jti, ex=LOGIN_COOLDOWN_SECONDS)
            logger.info(
                "session_kicked user_id=%s old_jti=%s new_jti=%s ip=%s cooldown=%ds",
                user_id,
                old_jti[:12],
                new_jti[:12],
                _extract_client_ip(request) if request else "-",
                LOGIN_COOLDOWN_SECONDS,
            )
    except Exception as exc:
        logger.warning("kick_previous_session_failed user_id=%s error=%s", user_id, exc)
    finally:
        await redis.close()


async def create_session(
    db: Session, user: User, request: Request = None, device_id: str = None
) -> dict:
    access_token, jti = create_access_token(subject=user.id)
    refresh_token = create_refresh_token()
    refresh_token_hash = hash_token(refresh_token)

    # ── 安全：登录冷却期检查（必须在 kick 之前）──
    # WHY: 如果当前用户正处于冷却期（说明刚刚被另一设备踢下线），
    #      拒绝创建新会话，防止被踢设备自动重登导致乒乓循环。
    try:
        cooldown_redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        cooldown_key = f"{LOGIN_COOLDOWN_PREFIX}{user.id}"
        cooldown_val = await cooldown_redis.get(cooldown_key)
        await cooldown_redis.close()
        if cooldown_val:
            logger.warning(
                "login_cooldown_active user_id=%s cooldown_val=%s ip=%s",
                user.id,
                cooldown_val[:12] if cooldown_val else "-",
                _extract_client_ip(request) if request else "-",
            )
            raise HTTPException(
                status_code=429,
                detail="登录过于频繁，请稍后再试",
            )
    except HTTPException:
        raise
    except Exception:
        pass

    # ── 安全：单会话强制 ──
    # 新会话创建时，将用户之前的活跃 JTI 加入黑名单，实现"一个账号只允许一个设备登录"
    # kick 内部会设置冷却期，防止被踢设备立即重登
    await kick_previous_session(user.id, jti, request)

    expires_at = datetime.utcnow() + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)

    user_agent = None
    ip_address = None
    if request:
        user_agent = request.headers.get("user-agent")
        ip_address = request.client.host if request.client else None

    session = UserSession(
        user_id=user.id,
        token=refresh_token_hash,
        refresh_token_hash=refresh_token_hash,
        # 安全：绑定 openid 到 refresh token，防止跨账号 token 滥用
        device_id=device_id or (user.wechat_openid or None),
        user_agent=user_agent,
        ip_address=ip_address,
        expires_at=expires_at,
        issued_at=datetime.utcnow(),
    )
    db.add(session)
    db.commit()

    await update_online_status(user, request, access_token, jti=jti)

    logger.info(
        "audit_session_created user_id=%s ip=%s device=%s jti=%s",
        user.id,
        _extract_client_ip(request) if request else "-",
        (device_id or user.wechat_openid or "-")[:16],
        jti[:12],
    )

    # 会话级传输加密密钥（AES-256-GCM）：随登录响应下发，仅存客户端内存。
    # Redis 不可用时为空串，客户端继续走旧路径。
    enc_key = await create_session_key(jti)

    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "expires_in": ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "enc_key": enc_key,
    }


async def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
    authorization: str | None = Header(default=None),
) -> User:
    token = parse_bearer_token(authorization)
    path = request.url.path if request else "-"
    client_ip = _extract_client_ip(request) if request else "-"
    token_fp = token_fingerprint(token)
    if not token:
        logger.warning(
            "auth_failed reason=missing_bearer path=%s ip=%s auth_header_present=%s",
            path,
            client_ip,
            bool(authorization),
        )
        raise HTTPException(status_code=401, detail="Not authenticated")

    try:
        payload = verify_token(token)
    except HTTPException as exc:
        logger.warning(
            "auth_failed reason=token_rejected path=%s ip=%s detail=%s token_fp=%s",
            path,
            client_ip,
            exc.detail,
            token_fp,
        )
        raise
    if not payload or payload.get("type") != "access":
        logger.warning(
            "auth_failed reason=invalid_token_payload path=%s ip=%s token_fp=%s payload_type=%s",
            path,
            client_ip,
            token_fp,
            payload.get("type") if isinstance(payload, dict) else None,
        )
        raise HTTPException(status_code=401, detail="Invalid or expired access token")

    user_id = payload.get("sub")
    if not user_id:
        logger.warning(
            "auth_failed reason=missing_sub path=%s ip=%s token_fp=%s",
            path,
            client_ip,
            token_fp,
        )
        raise HTTPException(status_code=401, detail="Invalid token payload")

    # 安全：检查 jti 黑名单（即时吊销：logout / force_logout / 新登录踢下线 后立即生效）
    jti = payload.get("jti")
    if jti:
        # ── 增强：读取黑名单原因，返回用户可读的提示 ──
        reason = await get_blacklist_reason(jti)
        if reason:
            detail = _JTI_REVOKE_REASON_MESSAGES.get(
                reason, "会话已失效，请重新登录"
            )
            logger.warning(
                "auth_failed reason=jti_blacklisted path=%s ip=%s token_fp=%s jti=%s jti_reason=%s",
                path,
                client_ip,
                token_fp,
                jti[:12],
                reason,
            )
            raise HTTPException(status_code=401, detail=detail)

    user = db.query(User).filter(User.id == user_id, User.del_flag == "0").first()
    if not user:
        logger.warning(
            "auth_failed reason=user_not_found path=%s ip=%s token_fp=%s user_id=%s",
            path,
            client_ip,
            token_fp,
            user_id,
        )
        raise HTTPException(status_code=401, detail="User not found")
    # 安全：账号被禁用时，拒绝所有请求
    if (user.status or "0") != "0":
        logger.warning(
            "auth_failed reason=user_disabled path=%s ip=%s user_id=%s status=%s",
            path,
            client_ip,
            user_id,
            user.status,
        )
        raise HTTPException(status_code=403, detail="Account disabled")

    # ── 安全：JTI 会话校验（替代原 token_id 比对）──
    # WHY: 每个 JTI 拥有独立的 Redis 会话键，不会互相覆盖。
    #      会话有效性通过 SESSION_PREFIX:{jti} 存在性判断，而非 token_id 字符串比对。
    #      单会话强制通过新登录时黑名单旧 JTI 实现，旧会话在此检查之前已被拦截。
    if jti:
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            try:
                session_key = f"{SESSION_PREFIX}{jti}"
                session_exists = await redis.exists(session_key)
                if not session_exists:
                    logger.warning(
                        "auth_failed reason=session_expired path=%s ip=%s token_fp=%s jti=%s user_id=%s",
                        path,
                        client_ip,
                        token_fp,
                        jti[:12],
                        user.id,
                    )
                    raise HTTPException(status_code=401, detail="会话已过期，请重新登录")
            finally:
                await redis.close()
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning(
                "auth_check_warning reason=session_check_skipped path=%s ip=%s token_fp=%s user_id=%s error=%s",
                path,
                client_ip,
                token_fp,
                user.id,
                exc,
            )
            pass

    await update_online_status(user, request, token, jti=jti)
    return user


async def get_optional_current_user(
    request: Request,
    db: Session = Depends(get_db),
    authorization: str | None = Header(default=None),
) -> User | None:
    """获取当前用户（可选鉴权）。

    与 get_current_user 不同：当未携带有效 token 时，不抛 401，
    而是返回 None。调用方自行根据 None 判断是否已登录。
    """
    token = parse_bearer_token(authorization)
    if not token:
        return None

    try:
        payload = verify_token(token)
    except HTTPException:
        return None
    if not payload or payload.get("type") != "access":
        return None

    user_id = payload.get("sub")
    if not user_id:
        return None

    # ── JTI 黑名单检查（增强：支持读取原因）──
    jti = payload.get("jti")
    if jti:
        reason = await get_blacklist_reason(jti)
        if reason:
            return None

    user = db.query(User).filter(User.id == user_id, User.del_flag == "0").first()
    if not user:
        return None
    if (user.status or "0") != "0":
        return None

    # ── JTI 会话校验（替代原 token_id 比对）──
    if jti:
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            try:
                session_key = f"{SESSION_PREFIX}{jti}"
                session_exists = await redis.exists(session_key)
                if not session_exists:
                    return None
            finally:
                await redis.close()
        except Exception:
            pass

    await update_online_status(user, request, token, jti=jti)
    return user


def mask_phone(phone: str) -> str:
    if len(phone) < 7:
        return phone
    return f"{phone[:3]}****{phone[-4:]}"


def verify_password_compatibility(plain_password: str, user: User) -> bool:
    """验证密码（统一使用 bcrypt）。"""
    if hasattr(user, "password") and user.password:
        try:
            from passlib.context import CryptContext
            pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
            return pwd_context.verify(plain_password, user.password)
        except Exception:
            return False
    return False


async def clear_verify_code_after_delay(
    user_id: int,
    phone: str,
    expected_token: str,
    verify_code: str,
    delay_seconds: int = 120,
) -> None:
    await asyncio.sleep(delay_seconds)
    redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
    try:
        current_token = await redis.get(f"{VERIFY_CODE_PREFIX}{phone}")
        if (current_token or "") != expected_token:
            return

        db = SessionLocal()
        try:
            user = (
                db.query(User).filter(User.id == user_id, User.del_flag == "0").first()
            )
            if not user:
                return
            if (user.verify_code or "") != verify_code:
                return
            user.verify_code = None
            db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()

        await redis.delete(f"{VERIFY_CODE_PREFIX}{phone}")
    finally:
        await redis.close()


async def send_code(payload: SendSmsRequest, request: Request, db: Session) -> dict:
    started = time.perf_counter()
    phone = (payload.phone or "").strip()
    if not phone or not phone.isdigit() or len(phone) < 11:
        raise HTTPException(status_code=400, detail="Invalid phone number")

    await check_rate_limit("sms", phone, limit=1, window=60)
    await check_rate_limit(
        "sms_ip",
        request.client.host if request.client else "127.0.0.1",
        limit=5,
        window=60,
    )

    user = db.query(User).filter(User.phone == phone, User.del_flag == "0").first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    result = await send_verify_code(phone)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    print(f"send_code provider_done elapsed_ms={elapsed_ms} phone={mask_phone(phone)}")

    body = result.get("body") or {}
    model = body.get("Model") or body.get("model") or {}
    verify_code = (
        model.get("VerifyCode") or model.get("verifyCode") or model.get("verify_code")
    )
    ok = (body.get("Code") == "OK") or (result.get("Code") == "OK")
    if not ok:
        code = body.get("Code") or result.get("Code") or "Unknown"
        message = body.get("Message") or result.get("Message") or "Failed to send SMS"
        raise HTTPException(
            status_code=400, detail=f"SMS provider error: {code} - {message}"
        )
    if not verify_code:
        raise HTTPException(
            status_code=500, detail="Missing VerifyCode from SMS provider"
        )

    user.verify_code = str(verify_code)
    db.commit()

    redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
    try:
        issued_at = int(datetime.utcnow().timestamp())
        nonce = secrets.token_urlsafe(8)
        token_value = f"{verify_code}|{issued_at}|{nonce}"
        await redis.setex(f"{VERIFY_CODE_PREFIX}{phone}", 180, token_value)
    finally:
        await redis.close()

    asyncio.create_task(
        clear_verify_code_after_delay(
            user.id, phone, token_value, str(verify_code), 120
        )
    )
    # 安全：响应中绝不返回 verify_code
    # 验证码仅通过短信发送 + 服务端 Redis/DB 暂存，消费后立即清除
    return {
        "message": "Verification code sent successfully",
        "phone": mask_phone(phone),
    }


async def phone_code_login(
    request: Request, payload: PhoneCodeLoginRequest, db: Session
) -> AuthResponse:
    await _verify_request_challenge(request, payload)

    phone = (payload.phone or "").strip()
    _bind_login_phone(request, phone)
    verify_code = (payload.verify_code or "").strip()
    await check_login_rate_limit(request)
    if not phone or not phone.isdigit() or len(phone) < 11:
        raise HTTPException(status_code=400, detail="Invalid phone")
    if not verify_code:
        raise HTTPException(status_code=400, detail="Missing verify_code")

    await check_rate_limit("login_code", phone, limit=10, window=60)

    user = db.query(User).filter(User.phone == phone, User.del_flag == "0").first()
    if not user:
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or verify_code")
    if (user.verify_code or "") != verify_code:
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or verify_code")

    redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
    try:
        key = f"{VERIFY_CODE_PREFIX}{phone}"
        cached_token = await redis.eval(
            "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]); end; return v",
            1,
            key,
        )
    finally:
        await redis.close()
    if not cached_token:
        user.verify_code = None
        db.commit()
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or verify_code")
    try:
        cached_code, issued_at_raw, _nonce = cached_token.split("|", 2)
        issued_at = int(issued_at_raw)
    except Exception:
        user.verify_code = None
        db.commit()
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or verify_code")
    if cached_code != verify_code:
        user.verify_code = None
        db.commit()
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or verify_code")
    if int(datetime.utcnow().timestamp()) - issued_at > 120:
        user.verify_code = None
        db.commit()
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or verify_code")

    await reset_login_failure(request)

    user.verify_code = None
    if payload.nickname and not (user.nickname or "").strip():
        user.nickname = payload.nickname.strip()
    if payload.avatar_url and not (user.avatar_url or "").strip():
        user.avatar_url = payload.avatar_url.strip()
    user.login_date = now_local_naive()

    db.add(user)
    db.commit()
    db.refresh(user)

    session_data = await create_session(db, user, request)
    return AuthResponse(
        token=session_data["access_token"],
        access_token=session_data["access_token"],
        refresh_token=session_data["refresh_token"],
        expires_in=session_data["expires_in"],
        enc_key=session_data.get("enc_key"),
        user=build_user_profile(user),
    )


WECHAT_APPID_CONFIG_KEYS = ("wechat.miniapp.appid", "WECHAT_MINIAPP_APPID")
WECHAT_SECRET_CONFIG_KEYS = ("wechat.miniapp.secret", "WECHAT_MINIAPP_SECRET")


def get_wechat_app_credentials(db: Session | None = None) -> tuple[str | None, str | None]:
    appid = (os.getenv("WECHAT_MINIAPP_APPID") or os.getenv("WECHAT_APPID") or "").strip() or None
    secret = (os.getenv("WECHAT_MINIAPP_SECRET") or os.getenv("WECHAT_SECRET") or "").strip() or None
    if appid and secret:
        return appid, secret

    session: Session | None = None
    if db is None:
        try:
            session = SessionLocal()
            db = session
        except Exception:
            db = None

    if db is None:
        return appid, secret

    try:
        rows = (
            db.execute(
                text(
                    """
                    SELECT config_key, config_value
                    FROM sys_config
                    WHERE config_key IN :keys
                    LIMIT 20
                    """
                ).bindparams(
                    bindparam(
                        "keys",
                        expanding=True,
                        value=[*WECHAT_APPID_CONFIG_KEYS, *WECHAT_SECRET_CONFIG_KEYS],
                    )
                )
            )
            .mappings()
            .all()
        )
        kv = {str(r["config_key"]): (str(r["config_value"]) if r["config_value"] is not None else "") for r in rows}
        if not appid:
            for key in WECHAT_APPID_CONFIG_KEYS:
                candidate = (kv.get(key) or "").strip()
                if candidate:
                    appid = candidate
                    break
        if not secret:
            for key in WECHAT_SECRET_CONFIG_KEYS:
                candidate = (kv.get(key) or "").strip()
                if candidate:
                    secret = candidate
                    break
    except Exception:
        pass
    finally:
        if session is not None:
            try:
                session.close()
            except Exception:
                pass

    return appid, secret


async def wechat_jscode2session(code: str, db: Session | None = None) -> dict:
    appid, secret = get_wechat_app_credentials(db)
    if not appid or not secret:
        raise HTTPException(status_code=500, detail="WeChat app config missing")

    url = "https://api.weixin.qq.com/sns/jscode2session"
    params = {
        "appid": appid,
        "secret": secret,
        "js_code": code,
        "grant_type": "authorization_code",
    }

    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(url, params=params)
        data = resp.json()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502, detail="WeChat service unavailable"
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=502, detail="WeChat service bad response"
        ) from exc

    if data.get("errcode"):
        errcode = data.get("errcode")
        errmsg = data.get("errmsg") or "code2Session failed"
        raise HTTPException(
            status_code=400, detail=f"WeChat code2session failed: {errcode} {errmsg}"
        )

    openid = (data.get("openid") or "").strip()
    session_key = (data.get("session_key") or "").strip()
    if not openid or not session_key:
        raise HTTPException(
            status_code=400, detail="WeChat code2session missing openid/session_key"
        )
    return data


WECHAT_ACCESS_TOKEN_CACHE_KEY = "wxapp:wechat:access_token"
_wechat_access_token_lock = asyncio.Lock()
_wechat_access_token_memory: dict[str, object] = {"access_token": None, "expires_at": 0.0}


async def wechat_get_access_token(force_refresh: bool = False, db: Session | None = None) -> str:
    if not force_refresh:
        token = _wechat_access_token_memory.get("access_token")
        expires_at = float(_wechat_access_token_memory.get("expires_at") or 0.0)
        if token and time.time() < expires_at:
            return str(token)

    redis = None
    if not force_refresh:
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            cached = await redis.get(WECHAT_ACCESS_TOKEN_CACHE_KEY)
            if cached:
                return cached
        except Exception:
            pass
        finally:
            if redis:
                try:
                    await redis.close()
                except Exception:
                    pass

    async with _wechat_access_token_lock:
        if not force_refresh:
            token = _wechat_access_token_memory.get("access_token")
            expires_at = float(_wechat_access_token_memory.get("expires_at") or 0.0)
            if token and time.time() < expires_at:
                return str(token)

        redis = None
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            if force_refresh:
                await redis.delete(WECHAT_ACCESS_TOKEN_CACHE_KEY)
            else:
                cached = await redis.get(WECHAT_ACCESS_TOKEN_CACHE_KEY)
                if cached:
                    return cached
        except Exception:
            redis = None

        appid, secret = get_wechat_app_credentials(db)
        if not appid or not secret:
            raise HTTPException(status_code=500, detail="WeChat app config missing")

        stable_url = "https://api.weixin.qq.com/cgi-bin/stable_token"
        stable_payload = {
            "grant_type": "client_credential",
            "appid": appid,
            "secret": secret,
            "force_refresh": bool(force_refresh),
        }

        try:
            async with httpx.AsyncClient(timeout=10) as client:
                resp = await client.post(stable_url, json=stable_payload)
                data = resp.json()
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail="WeChat service unavailable") from exc
        except ValueError as exc:
            raise HTTPException(status_code=502, detail="WeChat service bad response") from exc

        if data.get("errcode"):
            token_url = "https://api.weixin.qq.com/cgi-bin/token"
            params = {"grant_type": "client_credential", "appid": appid, "secret": secret}
            try:
                async with httpx.AsyncClient(timeout=10) as client:
                    resp = await client.get(token_url, params=params)
                    data = resp.json()
            except httpx.HTTPError as exc:
                raise HTTPException(status_code=502, detail="WeChat service unavailable") from exc
            except ValueError as exc:
                raise HTTPException(status_code=502, detail="WeChat service bad response") from exc

        if data.get("errcode"):
            errcode = data.get("errcode")
            errmsg = data.get("errmsg") or "get access_token failed"
            raise HTTPException(
                status_code=502, detail=f"WeChat get access_token failed: {errcode} {errmsg}"
            )

        access_token = (data.get("access_token") or "").strip()
        expires_in = int(data.get("expires_in") or 0)
        if not access_token or expires_in <= 0:
            raise HTTPException(status_code=502, detail="WeChat get access_token bad response")

        ttl = max(60, expires_in - 300)
        _wechat_access_token_memory["access_token"] = access_token
        _wechat_access_token_memory["expires_at"] = time.time() + float(ttl)

        if redis:
            try:
                await redis.set(WECHAT_ACCESS_TOKEN_CACHE_KEY, access_token, ex=ttl)
            except Exception:
                pass
            finally:
                try:
                    await redis.close()
                except Exception:
                    pass

        return access_token


async def wechat_get_phone_number(
    phone_code: str, session_key: str | None = None, db: Session | None = None
) -> str:
    phone_code = (phone_code or "").strip()
    if not phone_code:
        raise HTTPException(status_code=400, detail="Missing phone_code")

    async def fetch(access_token: str) -> dict:
        url = "https://api.weixin.qq.com/wxa/business/getuserphonenumber"
        params = {"access_token": access_token}
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                resp = await client.post(url, params=params, json={"code": phone_code})
            return resp.json()
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail="WeChat service unavailable") from exc
        except ValueError as exc:
            raise HTTPException(status_code=502, detail="WeChat service bad response") from exc

    access_token = await wechat_get_access_token(force_refresh=False, db=db)
    data = await fetch(access_token)
    errcode = data.get("errcode")
    if errcode:
        if int(errcode) in {40001, 42001}:
            access_token = await wechat_get_access_token(force_refresh=True, db=db)
            data = await fetch(access_token)
            errcode = data.get("errcode")

    if data.get("errcode"):
        errcode = data.get("errcode")
        errmsg = data.get("errmsg") or "getuserphonenumber failed"
        raise HTTPException(
            status_code=400, detail=f"WeChat getuserphonenumber failed: {errcode} {errmsg}"
        )

    phone_info = data.get("phone_info") or {}
    phone_number = (phone_info.get("phoneNumber") or phone_info.get("purePhoneNumber") or "").strip()
    if not phone_number:
        raise HTTPException(status_code=400, detail="WeChat getuserphonenumber missing phoneNumber")

    normalized = "".join(ch for ch in phone_number if ch.isdigit())
    if not normalized or len(normalized) < 8:
        raise HTTPException(status_code=400, detail="WeChat getuserphonenumber invalid phoneNumber")
    return normalized


async def wechat_phone_login(
    request: Request, payload: WeChatPhoneLoginRequest, db: Session
) -> AuthResponse:
    code = (payload.code or "").strip()
    phone_code = (payload.phone_code or "").strip()
    if not code or not phone_code:
        raise HTTPException(status_code=400, detail="Missing code or phone_code")

    await check_rate_limit(
        "login_ip",
        request.client.host if request.client else "127.0.0.1",
        limit=20,
        window=60,
    )

    data = await wechat_jscode2session(code, db=db)
    openid = (data.get("openid") or "").strip()
    session_key = (data.get("session_key") or "").strip()
    if not openid or not session_key:
        raise HTTPException(status_code=400, detail="Invalid WeChat response")

    try:
        phone_number = await wechat_get_phone_number(phone_code, session_key, db=db)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=f"Phone number fetch failed: {str(e)}"
        )

    user = (
        db.query(User).filter(User.phone == phone_number, User.del_flag == "0").first()
    )
    if not user:
        raise HTTPException(status_code=403, detail="该手机号未授权，请联系管理员授权")

    if not user.wechat_openid:
        user.wechat_openid = openid
        db.add(user)
        db.commit()
        db.refresh(user)
    elif user.wechat_openid != openid:
        raise HTTPException(status_code=403, detail="该手机号已绑定其他微信账号")

    updated = False
    if payload.nickname and (payload.nickname.strip() != (user.nickname or "").strip()):
        user.nickname = payload.nickname.strip()
        updated = True
    if payload.avatar_url and (
        payload.avatar_url.strip() != (user.avatar_url or "").strip()
    ):
        user.avatar_url = payload.avatar_url.strip()
        updated = True

    user.login_date = now_local_naive()
    updated = True

    if updated:
        db.add(user)
        db.commit()
        db.refresh(user)

    session_data = await create_session(db, user, request)
    return AuthResponse(
        token=session_data["access_token"],
        access_token=session_data["access_token"],
        refresh_token=session_data["refresh_token"],
        expires_in=session_data["expires_in"],
        enc_key=session_data.get("enc_key"),
        user=build_user_profile(user),
    )


async def phone_login(
    request: Request, payload: PhoneLoginRequest, db: Session
) -> AuthResponse:
    await _verify_request_challenge(request, payload)

    phone = (payload.phone or "").strip()
    _bind_login_phone(request, phone)
    await check_login_rate_limit(request)

    # ── 密码获取优先级（安全：优先 RSA 公钥加密，逐步废弃 AES 和明文）──
    # 1. RSA-OAEP-256 公钥加密（推荐）：payload.password_cipher + payload.kid
    # 2. 过渡期 AES-GCM 加密：header X-Password-Encrypted=true + 旧 AES key
    # 3. 明文密码（已废弃，仅在 HTTP 无加密模式下过渡使用）
    raw_password: str | None = None

    if payload.password_cipher:
        # 优先 RSA 公钥加密（推荐方式）
        raw_password = rsa_decrypt_password(
            payload.password_cipher, kid=payload.kid
        )
    elif payload.password:
        raw_password = payload.password or ""
        password_encrypted = (
            request.headers.get("X-Password-Encrypted")
            or request.headers.get("x-password-encrypted")
        )
        if password_encrypted and password_encrypted.lower() == "true" and raw_password:
            # 过渡期：旧 AES-GCM 加密（已废弃）
            logger.warning(
                "deprecated_aes_password path=%s ip=%s "
                "请前端尽快升级为 RSA 公钥加密",
                request.url.path,
                _extract_client_ip(request),
            )
            raw_password = decrypt_password(raw_password)

    if not phone or not raw_password:
        raise HTTPException(status_code=400, detail="Missing phone or password")

    if not phone.isdigit() or len(phone) < 8:
        raise HTTPException(status_code=400, detail="Invalid phone")

    user = db.query(User).filter(User.phone == phone, User.del_flag == "0").first()
    if not user:
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or password")

    if not verify_password_compatibility(raw_password, user):
        await increment_login_failure(request)
        raise HTTPException(status_code=401, detail="Invalid phone or password")

    await reset_login_failure(request)

    # 反向补充 bcrypt：若用户仅有 PBKDF2 密码（存量数据），登录成功后写入 bcrypt hash
    # 这是 schema 统一迁移路径的关键步骤，确保所有活跃用户逐步获得 bcrypt 密码
    if not (user.password and user.password != ''):
        try:
            from passlib.context import CryptContext
            pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
            user.password = pwd_context.hash(raw_password)
            logger.info("bcrypt_backfill user_id=%s 已从 PBKDF2 登录补充 bcrypt 密码", user.id)
        except Exception:
            pass

    if payload.nickname and not (user.nickname or "").strip():
        user.nickname = payload.nickname.strip()
    if payload.avatar_url and not (user.avatar_url or "").strip():
        user.avatar_url = payload.avatar_url.strip()

    user.login_date = now_local_naive()
    db.add(user)
    db.commit()
    db.refresh(user)

    session_data = await create_session(db, user, request)
    return AuthResponse(
        token=session_data["access_token"],
        access_token=session_data["access_token"],
        refresh_token=session_data["refresh_token"],
        expires_in=session_data["expires_in"],
        enc_key=session_data.get("enc_key"),
        user=build_user_profile(user),
    )


async def wechat_login(
    request: Request, payload: WeChatLoginRequest, db: Session
) -> AuthResponse:
    code = (payload.code or "").strip()
    if not code:
        raise HTTPException(status_code=400, detail="Missing code")

    await check_rate_limit(
        "login_ip",
        request.client.host if request.client else "127.0.0.1",
        limit=20,
        window=60,
    )

    data = await wechat_jscode2session(code, db=db)
    openid = (data.get("openid") or "").strip()
    if not openid:
        raise HTTPException(status_code=400, detail="Invalid WeChat response")

    user = (
        db.query(User)
        .filter(User.wechat_openid == openid, User.del_flag == "0")
        .first()
    )
    if not user:
        base_username = f"wx_{openid[-12:]}" if len(openid) >= 12 else f"wx_{openid}"
        username = base_username
        if db.query(User).filter(User.phone == username).first():
            username = f"{base_username}_{secrets.token_hex(3)}"
            username = username[:30]
        nickname = (payload.nickname or "").strip() or username
        user = User(
            phone=username,
            wechat_openid=openid,
            nickname=nickname,
            avatar_url=(payload.avatar_url or "").strip() or None,
            department="小程序端",
            status="0",
            del_flag="0",
            create_by="system",
        )
        user.login_date = now_local_naive()
        db.add(user)
        db.commit()
        db.refresh(user)

    updated = False
    if payload.nickname and (payload.nickname.strip() != (user.nickname or "").strip()):
        user.nickname = payload.nickname.strip()
        updated = True
    if payload.avatar_url and (
        payload.avatar_url.strip() != (user.avatar_url or "").strip()
    ):
        user.avatar_url = payload.avatar_url.strip()
        updated = True

    user.login_date = now_local_naive()
    updated = True

    if updated:
        db.add(user)
        db.commit()
        db.refresh(user)

    session_data = await create_session(db, user, request)
    return AuthResponse(
        token=session_data["access_token"],
        access_token=session_data["access_token"],
        refresh_token=session_data["refresh_token"],
        expires_in=session_data["expires_in"],
        enc_key=session_data.get("enc_key"),
        user=build_user_profile(user),
    )


def list_all_users(db: Session) -> SysUserListResponse:
    rows = db.query(User).filter(User.del_flag == "0").order_by(User.id.asc()).all()
    user_ids = [row.id for row in rows]
    role_map: dict[int, list[dict]] = {}
    if user_ids:
        try:
            stmt = text(
                """
                    SELECT ur.user_id AS user_id, r.role_id AS role_id, r.role_name AS role_name
                    FROM sys_user_role ur
                    JOIN sys_role r ON ur.role_id = r.role_id
                    WHERE ur.user_id IN :user_ids AND r.del_flag = '0' AND r.status = '0'
                    ORDER BY ur.user_id ASC, r.role_id ASC
                    """
            ).bindparams(bindparam("user_ids", expanding=True))
            for record in db.execute(stmt, {"user_ids": user_ids}).mappings().all():
                uid = int(record["user_id"])
                role_map.setdefault(uid, []).append(
                    {"role_id": int(record["role_id"]), "role_name": record["role_name"]}
                )
        except SQLAlchemyError:
            role_map = {}

    items: list[SysUserInfo] = []
    for row in rows:
        base = build_sys_user_info(row)
        role_items = role_map.get(row.id, [])
        role_ids = [r["role_id"] for r in role_items]
        role_names = [r["role_name"] for r in role_items]
        primary_role_id = role_ids[0] if role_ids else None
        primary_role_name = role_names[0] if role_names else None
        items.append(
            base.model_copy(
                update={
                    "role_ids": role_ids,
                    "role_names": role_names,
                    "roles": ",".join(role_names) if role_names else None,
                    "primary_role_id": primary_role_id,
                    "primary_role_name": primary_role_name,
                }
            )
        )
    return SysUserListResponse(total=len(items), items=items)


def update_profile(
    payload: UpdateProfileRequest, user: User, db: Session
) -> UserProfile:
    if payload.nickname is not None:
        user.nickname = payload.nickname.strip()
    if payload.avatar_url is not None:
        avatar_url = payload.avatar_url.strip()
        user.avatar_url = avatar_url or None
    if payload.real_name is not None:
        user.real_name = payload.real_name.strip()
        computed = name_to_pinyin(user.real_name)
        if computed:
            user.name_pinyin = computed
    if payload.department is not None:
        user.department = payload.department.strip()
    if payload.phone is not None:
        phone = payload.phone.strip()
        if phone and (not phone.isdigit() or len(phone) < 8):
            raise HTTPException(status_code=400, detail="Invalid phone number")
        user.phone = phone
    if payload.sex is not None:
        user.sex = payload.sex
    if payload.email is not None:
        user.email = payload.email.strip()
    if payload.login_date is not None:
        user.login_date = payload.login_date

    user.updated_at = datetime.utcnow()
    db.add(user)
    db.commit()
    db.refresh(user)
    return build_user_profile(user)


async def change_password(
    payload: ChangePasswordRequest, user: User, db: Session
) -> dict:
    if not verify_password_compatibility(payload.old_password, user):
        raise HTTPException(status_code=400, detail="Old password incorrect")

    # 统一使用 bcrypt 存储密码（不再写入 password_hash / password_salt）
    try:
        from passlib.context import CryptContext

        pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
        user.password = pwd_context.hash(payload.new_password)
    except Exception:
        raise HTTPException(status_code=500, detail="Password hashing failed")

    user.updated_at = datetime.utcnow()
    db.add(user)
    db.commit()

    # 安全：密码重置后，吊销该用户所有现有会话，强制重新登录
    await revoke_all_user_sessions(db, user.id, reason="password_changed")
    logger.info("audit_password_changed user_id=%s", user.id)

    return {"success": True, "message": "Password updated successfully"}


async def refresh_token_endpoint(
    payload: TokenRefreshRequest, request: Request, db: Session
) -> AuthResponse:
    refresh_token = payload.refresh_token
    token_hash = hash_token(refresh_token)

    await check_rate_limit(
        "refresh_ip",
        request.client.host if request.client else "127.0.0.1",
        limit=30,
        window=60,
    )

    session = (
        db.query(UserSession)
        .filter(
            UserSession.refresh_token_hash == token_hash,
            UserSession.revoked.is_(False),
            UserSession.expires_at > datetime.utcnow(),
        )
        .first()
    )

    if not session:
        raise HTTPException(status_code=403, detail="Invalid or expired refresh token")

    # 安全：设备指纹绑定检查
    if (
        payload.device_id
        and session.device_id
        and payload.device_id != session.device_id
    ):
        # 设备不匹配 → 撤销该用户所有会话（防止 refresh token 被盗用）
        db.query(UserSession).filter(UserSession.user_id == session.user_id).update(
            {"revoked": True}
        )
        db.commit()
        logger.warning(
            "security_device_mismatch user_id=%s ip=%s",
            session.user_id,
            _extract_client_ip(request),
        )
        raise HTTPException(
            status_code=403,
            detail="Security alert: Device mismatch. All sessions revoked.",
        )

    user = (
        db.query(User).filter(User.id == session.user_id, User.del_flag == "0").first()
    )
    if not user:
        raise HTTPException(status_code=403, detail="User not found")

    # 安全：refresh token 轮换（旧 token 已消费，发新 token）
    # ── 提取旧 access token 的 JTI，用于后续黑名单化 ──
    old_jti = None
    old_auth = request.headers.get("Authorization") or request.headers.get("authorization") or ""
    old_access_token = parse_bearer_token(old_auth)
    if old_access_token:
        try:
            old_payload = verify_token(old_access_token)
            old_jti = old_payload.get("jti") if isinstance(old_payload, dict) else None
        except Exception:
            old_jti = None

    session.revoked = True
    db.add(session)
    db.commit()

    new_session_data = await create_session(
        db, user, request, device_id=payload.device_id
    )

    # ── 安全：刷新后将旧 JTI 加入黑名单，防止旧 token 继续使用 ──
    # WHY: token 刷新后，旧 access token 在 JWT 有效期内（最多 15 分钟）仍可通过签名验证。
    #      将其 JTI 黑名单化，确保旧 token 在下次请求时被即时拦截。
    new_jti = None
    try:
        new_payload = verify_token(new_session_data["access_token"])
        new_jti = new_payload.get("jti") if isinstance(new_payload, dict) else None
    except Exception:
        pass
    if old_jti and new_jti and old_jti != new_jti:
        await add_token_to_blacklist(old_jti, reason="refreshed")
        # 清理旧 JTI 的会话键
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            await redis.delete(f"{SESSION_PREFIX}{old_jti}")
            await redis.close()
        except Exception:
            pass
        await delete_session_key(old_jti)
        logger.info("refresh_jti_blacklisted old_jti=%s new_jti=%s", old_jti[:12], new_jti[:12])

    return AuthResponse(
        token=new_session_data["access_token"],
        access_token=new_session_data["access_token"],
        refresh_token=new_session_data["refresh_token"],
        expires_in=new_session_data["expires_in"],
        enc_key=new_session_data.get("enc_key"),
        user=build_user_profile(user),
    )


async def logout(authorization: str | None, db: Session) -> dict:
    token = parse_bearer_token(authorization)
    if not token:
        return {"success": True}

    try:
        payload = verify_token(token)
    except Exception:
        return {"success": True}

    if payload:
        user_id = payload.get("sub")
        jti = payload.get("jti")

        # 吊销 DB 中的 refresh token session
        session = (
            db.query(UserSession)
            .filter(UserSession.user_id == user_id, UserSession.revoked.is_(False))
            .order_by(UserSession.last_used_at.desc())
            .first()
        )
        if session:
            session.revoked = True
            db.commit()

        # 将当前 access token 的 jti 加入 Redis 黑名单（即时失效）
        if jti:
            await add_token_to_blacklist(jti, reason="logout")
            # ── 清理 JTI 会话键与会话加密密钥 ──
            try:
                redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
                await redis.delete(f"{SESSION_PREFIX}{jti}")
                await redis.delete(f"{USER_ACTIVE_JTI}{user_id}")
                await redis.close()
            except Exception:
                pass
            await delete_session_key(jti)

        await remove_online_status(user_id)

    logger.info("audit_logout user_id=%s", user_id)
    return {"success": True}


async def force_logout(
    request: Request, payload: dict, x_internal_token: str | None, db: Session
) -> dict:
    internal_expected = (os.getenv("INTERNAL_API_TOKEN") or "").strip()
    client_host = request.client.host if request.client else ""
    if internal_expected:
        if (x_internal_token or "") != internal_expected:
            raise HTTPException(status_code=403, detail="Forbidden")
    else:
        if client_host not in {"127.0.0.1", "::1"}:
            raise HTTPException(status_code=403, detail="Forbidden")

    token = payload.get("token")
    user_id = payload.get("user_id")

    if token and not user_id:
        try:
            decoded = verify_token(token)
            if decoded and decoded.get("type") == "access":
                user_id = decoded.get("sub")
        except Exception:
            user_id = None

    if token and not user_id:
        session = (
            db.query(UserSession)
            .filter(
                (UserSession.token == token) | (UserSession.refresh_token_hash == token)
            )
            .first()
        )
        if session:
            user_id = session.user_id

    if user_id:
        # ── 安全：黑名单化该用户的活跃 JTI，实现即时强制下线 ──
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            active_jti = await redis.get(f"{USER_ACTIVE_JTI}{user_id}")
            if active_jti:
                await add_token_to_blacklist(active_jti, reason="force_logout")
                await redis.delete(f"{SESSION_PREFIX}{active_jti}")
            await redis.delete(f"{USER_ACTIVE_JTI}{user_id}")
            await redis.close()
        except Exception:
            pass

        now = datetime.utcnow()
        db.query(UserSession).filter(UserSession.user_id == user_id).update(
            {"revoked": True, "revoked_at": now, "revoked_reason": "force_logout"},
            synchronize_session=False,
        )
        db.commit()
        await remove_online_status(user_id)
        logger.info("audit_force_logout user_id=%s", user_id)
        return {"success": True, "message": "User sessions cleared"}

    return {"success": False, "message": "Invalid payload"}


async def get_online_count() -> dict:
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        now = time.time()
        await redis.zremrangebyscore(ONLINE_USER_KEY, 0, now - ONLINE_THRESHOLD_SECONDS)
        count = await redis.zcard(ONLINE_USER_KEY)
        await redis.close()
        return {"count": count}
    except Exception:
        return {"count": 0}
