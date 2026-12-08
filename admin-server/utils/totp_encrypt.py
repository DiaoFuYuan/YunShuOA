"""
TOTP 密钥信封加密模块

TOTP Secret 不能在数据库明文保存，使用 AES-256-GCM 信封加密：
- 主密钥仅来自独立环境变量 TOTP_ENCRYPTION_KEY（禁止回退到 AES_SECRET_KEY）
- 数据库存储格式：key_version(4B) + nonce(12B) + ciphertext + tag(16B)，Base64 编码
- 支持密钥轮换：旧版本解密 + 新版本重加密
- 启动时缺少 TOTP_ENCRYPTION_KEY 安全失败（raise RuntimeError）

恢复码使用 SHA-256 单向哈希，不在此模块范围内。
"""
import base64
import hashlib
import os
import secrets
import struct
from typing import Optional, Tuple

from utils.log_util import logger

# ── 密钥管理 ──
# 当前活跃密钥版本
_CURRENT_KEY_VERSION: int = 1
# 所有已知密钥版本 {version: key_bytes}
_KNOWN_KEYS: dict[int, bytes] = {}


def _load_keys() -> None:
    """
    从环境变量加载 TOTP 加密密钥。

    格式：TOTP_ENCRYPTION_KEY="v1:hexkey1,v2:hexkey2"
    或单密钥：TOTP_ENCRYPTION_KEY="hexkey"（默认 v1）

    禁止回退到 AES_SECRET_KEY。
    """
    raw = os.getenv('TOTP_ENCRYPTION_KEY', '').strip()
    if not raw:
        # 禁止回退
        raise RuntimeError(
            'TOTP_ENCRYPTION_KEY is not set. '
            'TOTP secret encryption requires a dedicated server-side key. '
            'Falling back to AES_SECRET_KEY is FORBIDDEN because that key '
            'may be exposed to frontend bundles. '
            'Set TOTP_ENCRYPTION_KEY in environment to start.'
        )

    # 格式: "v1:hexkey1,v2:hexkey2" 或 "hexkey"
    global _CURRENT_KEY_VERSION, _KNOWN_KEYS
    _KNOWN_KEYS.clear()

    if ',' in raw or ':' in raw:
        parts = [p.strip() for p in raw.split(',')]
        for part in parts:
            if ':' in part:
                ver_str, key_hex = part.split(':', 1)
                ver = int(ver_str.strip().lstrip('vV'))
                key = _hex_to_key(key_hex.strip())
                _KNOWN_KEYS[ver] = key
            else:
                key = _hex_to_key(part.strip())
                _KNOWN_KEYS[1] = key
        if _KNOWN_KEYS:
            _CURRENT_KEY_VERSION = max(_KNOWN_KEYS.keys())
    else:
        key = _hex_to_key(raw)
        _KNOWN_KEYS[1] = key
        _CURRENT_KEY_VERSION = 1


def _hex_to_key(hex_str: str) -> bytes:
    """将十六进制字符串转换为 32 字节 AES-256 密钥"""
    value = hex_str.strip().strip("'").strip('"')
    try:
        key = bytes.fromhex(value)
    except ValueError:
        key = hashlib.sha256(value.encode('utf-8')).digest()
    if len(key) < 32:
        key = hashlib.sha256(key).digest()
    return key[:32]


# 模块加载时初始化
_load_keys()


def encrypt_totp_secret(plaintext: str, key_version: int = None) -> Tuple[str, int]:
    """
    使用 AES-256-GCM 加密 TOTP 密钥。

    输出格式：Base64(key_version:4B + nonce:12B + ciphertext + tag:16B)

    Args:
        plaintext: Base32 TOTP 密钥明文
        key_version: 指定密钥版本（None=使用当前版本）

    Returns:
        (base64_encoded_blob, key_version)
    """
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    if key_version is None:
        key_version = _CURRENT_KEY_VERSION

    key = _KNOWN_KEYS.get(key_version)
    if not key:
        raise RuntimeError(f'TOTP encryption key version {key_version} not found')

    nonce = secrets.token_bytes(12)
    aesgcm = AESGCM(key)
    # encrypt() returns ciphertext || tag
    ciphertext_with_tag = aesgcm.encrypt(nonce, plaintext.encode('utf-8'), None)

    # 组装：key_version(4B big-endian) + nonce(12B) + ciphertext+tag
    header = struct.pack('>I', key_version)
    blob = header + nonce + ciphertext_with_tag
    return base64.b64encode(blob).decode('ascii'), key_version


def decrypt_totp_secret(encrypted_blob: str) -> Optional[str]:
    """
    使用 AES-256-GCM 解密 TOTP 密钥。

    输入格式：Base64(key_version:4B + nonce:12B + ciphertext + tag:16B)
    自动识别 key_version 并选择对应密钥解密。

    Returns:
        TOTP 密钥明文，或 None（解密失败）
    """
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    try:
        blob = base64.b64decode(encrypted_blob.encode('ascii'))
    except Exception:
        logger.warning('TOTP secret: invalid base64 encoding')
        return None

    if len(blob) < 33:  # 4(header) + 12(nonce) + 16(tag) + 1(min ciphertext)
        logger.warning('TOTP secret: blob too short')
        return None

    # 解析 header
    key_version = struct.unpack('>I', blob[:4])[0]
    nonce = blob[4:16]
    ciphertext_with_tag = blob[16:]

    key = _KNOWN_KEYS.get(key_version)
    if not key:
        logger.error(f'TOTP secret: unknown key version {key_version}')
        return None

    try:
        aesgcm = AESGCM(key)
        plaintext = aesgcm.decrypt(nonce, ciphertext_with_tag, None)
        return plaintext.decode('utf-8')
    except Exception as e:
        logger.warning(f'TOTP secret decryption failed (v{key_version}): {e}')
        return None


def reencrypt_totp_secret(encrypted_blob: str) -> Optional[Tuple[str, int]]:
    """
    密钥轮换：用当前版本重新加密旧版本的 TOTP 密钥。

    Returns:
        (new_encrypted_blob, new_key_version) 或 None（解密失败）
    """
    plaintext = decrypt_totp_secret(encrypted_blob)
    if plaintext is None:
        return None
    return encrypt_totp_secret(plaintext, _CURRENT_KEY_VERSION)


def wrap_totp_secret(plain_secret: str) -> str:
    """封装 TOTP 密钥为数据库存储格式"""
    ct, _ = encrypt_totp_secret(plain_secret)
    return ct


def unwrap_totp_secret(wrapped: str) -> Optional[str]:
    """从数据库存储格式解封 TOTP 密钥"""
    return decrypt_totp_secret(wrapped)


def is_totp_upgrade_needed(encrypted_blob: str) -> bool:
    """检查是否需要密钥轮换（版本不是最新）"""
    try:
        blob = base64.b64decode(encrypted_blob.encode('ascii'))
        if len(blob) < 4:
            return True
        key_version = struct.unpack('>I', blob[:4])[0]
        return key_version != _CURRENT_KEY_VERSION
    except Exception:
        return True
