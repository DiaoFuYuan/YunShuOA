"""
TOTP 工具模块

实现基于 RFC 6238 的 TOTP（基于时间的一次性密码）：
- 密钥生成（Base32 编码）
- 动态码校验（前后各允许 TOTP_WINDOW 个时间窗口）
- 恢复码生成与哈希校验

生产环境建议增加 WebAuthn/通行密钥支持（待后续集成）。
"""
import base64
import hashlib
import hmac
import secrets
import struct
import time
from typing import List, Optional, Tuple

from config.security_config import (
    TOTP_DIGITS,
    TOTP_INTERVAL,
    TOTP_WINDOW,
    RECOVERY_CODE_COUNT,
    RECOVERY_CODE_LENGTH,
)


def generate_totp_secret() -> str:
    """
    生成 TOTP 密钥（Base32 编码，20 字节随机数）。

    兼容 Google Authenticator、Authy 等标准 TOTP 应用。
    """
    raw = secrets.token_bytes(20)  # 160 bit
    return base64.b32encode(raw).decode('ascii').rstrip('=')


def generate_totp_uri(
    secret: str,
    account_name: str,
    issuer: str = 'Dash-Admin',
) -> str:
    """
    生成 otpauth:// URI（用于二维码）。

    Args:
        secret: Base32 编码的 TOTP 密钥
        account_name: 用户账号名
        issuer: 签发者名称

    Returns:
        otpauth://totp/... URI
    """
    from urllib.parse import quote
    return (
        f'otpauth://totp/{quote(f"{issuer}:{account_name}")}'
        f'?secret={secret}'
        f'&issuer={quote(issuer)}'
        f'&algorithm=SHA1'
        f'&digits={TOTP_DIGITS}'
        f'&period={TOTP_INTERVAL}'
    )


def _hotp(key: bytes, counter: int, digits: int = TOTP_DIGITS) -> int:
    """
    HMAC-based One-Time Password (RFC 4226)。

    Args:
        key: 共享密钥（原始字节）
        counter: 计数器（8 字节大端整数）
        digits: 输出位数

    Returns:
        digits 位 HOTP 值
    """
    counter_bytes = struct.pack('>Q', counter)
    hs = hmac.new(key, counter_bytes, hashlib.sha1).digest()
    offset = hs[-1] & 0x0F
    # 取 4 字节
    binary = (
        ((hs[offset] & 0x7F) << 24)
        | ((hs[offset + 1] & 0xFF) << 16)
        | ((hs[offset + 2] & 0xFF) << 8)
        | (hs[offset + 3] & 0xFF)
    )
    otp = binary % (10 ** digits)
    return otp


def get_totp_value(secret: str, timestamp: Optional[float] = None) -> int:
    """
    根据密钥和时间戳计算 TOTP 值。

    Args:
        secret: Base32 编码的密钥
        timestamp: Unix 时间戳（None 则使用当前时间）

    Returns:
        TOTP 数值
    """
    if timestamp is None:
        timestamp = time.time()
    counter = int(timestamp // TOTP_INTERVAL)
    # 解码 Base32（添加填充）
    padded = secret + ('=' * (-len(secret) % 8))
    key = base64.b32decode(padded.upper())
    return _hotp(key, counter, TOTP_DIGITS)


def verify_totp(
    secret: str,
    code: str,
    window: int = TOTP_WINDOW,
) -> bool:
    """
    校验 TOTP 动态码。

    前后各允许 window 个时间窗口，兼容客户端时钟偏差。

    Args:
        secret: Base32 编码的密钥
        code: 用户输入的 6 位验证码
        window: 前后允许的时间窗口数

    Returns:
        是否验证通过
    """
    try:
        code_int = int(code)
    except (ValueError, TypeError):
        return False

    now = time.time()
    for offset in range(-window, window + 1):
        check_time = now + (offset * TOTP_INTERVAL)
        if get_totp_value(secret, timestamp=check_time) == code_int:
            return True
    return False


# ── 恢复码 ──

def generate_recovery_codes(count: int = RECOVERY_CODE_COUNT) -> List[str]:
    """
    生成一次性恢复码。

    每个恢复码为随机十六进制字符串，用于账户恢复。
    数据库只保存哈希，不保存明文。

    Returns:
        明文恢复码列表（仅展示一次给用户）
    """
    codes = []
    for _ in range(count):
        code = secrets.token_hex(RECOVERY_CODE_LENGTH // 2)
        codes.append(code)
    return codes


def hash_recovery_code(code: str) -> str:
    """
    对恢复码取 SHA-256 哈希。

    数据库只存储哈希值。
    """
    return hashlib.sha256(f"recovery:{code}".encode()).hexdigest()


def verify_recovery_code(code: str, hashed_codes: List[str]) -> Tuple[bool, Optional[int]]:
    """
    校验恢复码是否匹配。

    Args:
        code: 用户输入的恢复码
        hashed_codes: 数据库中存储的哈希列表

    Returns:
        (是否匹配, 匹配的索引位置)
    """
    code_hash = hash_recovery_code(code)
    for i, stored_hash in enumerate(hashed_codes):
        if hmac.compare_digest(code_hash, stored_hash):
            return True, i
    return False, None
