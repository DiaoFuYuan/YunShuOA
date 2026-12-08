import base64
import json
import os


class AESCipher:
    def __init__(self, key: str, iv: str):
        self.key = key.encode("utf-8")
        self.iv = iv.encode("utf-8")

    def encrypt(self, data: str) -> str:
        """
        AES-128-CBC 加密
        """
        from Crypto.Cipher import AES
        from Crypto.Util.Padding import pad

        cipher = AES.new(self.key, AES.MODE_CBC, self.iv)
        ct_bytes = cipher.encrypt(pad(data.encode("utf-8"), AES.block_size))
        return base64.b64encode(ct_bytes).decode("utf-8")

    def decrypt(self, ct: str) -> str:
        """
        AES-128-CBC 解密
        """
        try:
            from Crypto.Cipher import AES
            from Crypto.Util.Padding import unpad

            ct_bytes = base64.b64decode(ct)
            cipher = AES.new(self.key, AES.MODE_CBC, self.iv)
            pt = unpad(cipher.decrypt(ct_bytes), AES.block_size)
            return pt.decode("utf-8")
        except Exception as e:
            raise ValueError(f"Decryption failed: {str(e)}")


# 已知弱值（历史遗留、被写进小程序包）
_WEAK_CRYPTO_VALUES = frozenset(
    {
        "1234567890123456",
        "6543210987654321",
        "0123456789abcdef",
        "abcdef0123456789",
        "abcdefghijklmnop",
        "0000000000000000",
        "1111111111111111",
    }
)


def _looks_weak(value: str) -> bool:
    """判断 legacy 密钥/IV 是否为可猜解弱值（仅用于告警，不阻断启动）。"""
    if value in _WEAK_CRYPTO_VALUES:
        return True
    if value.isdigit():          # 纯数字
        return True
    if len(set(value)) <= 4:     # 字符种类过少（aaaa… / ababab…）
        return True
    return False


def _get_crypto_key_iv():
    AES_key = os.getenv("CRYPTO_AES_KEY")
    AES_iv = os.getenv("CRYPTO_AES_IV")
    if not AES_key or not AES_iv:
        raise RuntimeError(
            "CRYPTO_AES_KEY and CRYPTO_AES_IV must be set in .env "
            "(must match the frontend mini-app encryption config)"
        )
    if len(AES_key.encode("utf-8")) != 16 or len(AES_iv.encode("utf-8")) != 16:
        raise RuntimeError("CRYPTO_AES_KEY and CRYPTO_AES_IV must be exactly 16 bytes (AES-128)")
    return AES_key, AES_iv


def _warn_if_weak_key(key: str, iv: str) -> None:
    """启动期弱密钥告警（对应审计项 H1）。

    WHY 只告警不退出：legacy 通道仍服务未升级的小程序，硬失败会让现网全挂。
    真正的消除路径是「客户端全量升级 → ENCRYPTION_SESSION_ONLY=true → 轮换/删除
    该密钥」，见 docs/h1-fixed-key-retirement.md。
    """
    import logging

    logger = logging.getLogger(__name__)
    if _looks_weak(key):
        logger.warning(
            "legacy_crypto_weak_key key_looks_guessable=1 "
            "action=plan_rotation_and_enable_session_only "
            "doc=docs/h1-fixed-key-retirement.md"
        )
    if iv.strip() == "0" * len(iv.strip()) or _looks_weak(iv):
        logger.warning(
            "legacy_crypto_weak_iv iv_looks_guessable=1 "
            "action=plan_rotation_and_enable_session_only"
        )


AES_key, AES_iv = _get_crypto_key_iv()
_warn_if_weak_key(AES_key, AES_iv)
cipher = AESCipher(AES_key, AES_iv)


def encrypt_data(data: dict) -> str:
    """【旧路径】AES-128-CBC + 固定 IV，使用全局固定密钥。

    仅用于兼容未升级的客户端；新客户端应使用会话级 AES-256-GCM。
    WHY: 固定密钥 + 固定 IV 无认证，可篡改且有填充预言，不能作为安全边界。
    """
    return cipher.encrypt(json.dumps(data))


def decrypt_data(payload: str) -> dict:
    """【旧路径】AES-128-CBC 解密（兼容旧客户端）。"""
    decrypted_str = cipher.decrypt(payload)
    return json.loads(decrypted_str)


# ─────────────────────────── 会话级 AES-256-GCM ───────────────────────────
# 与旧路径的区别：
#   1. 密钥随会话下发（Redis 存储，登出/过期即废），不在客户端代码里
#   2. GCM 带认证标签，密文被篡改会直接解密失败（无填充预言）
#   3. 每条消息随机 nonce，相同明文产生不同密文


def encrypt_gcm(key: bytes, data: dict) -> str:
    """AES-256-GCM 加密 dict → urlsafe-base64(nonce(12) + ciphertext + tag(16))"""
    from Crypto.Cipher import AES
    from Crypto.Random import get_random_bytes

    nonce = get_random_bytes(12)
    cipher = AES.new(key, AES.MODE_GCM, nonce=nonce)
    ct, tag = cipher.encrypt_and_digest(json.dumps(data).encode("utf-8"))
    return base64.urlsafe_b64encode(nonce + ct + tag).decode("utf-8")


def decrypt_gcm(key: bytes, payload: str) -> dict:
    """AES-256-GCM 解密（认证失败抛 ValueError，调用方必须按 400 处理）"""
    from Crypto.Cipher import AES

    s = (payload or "").strip()
    if not s:
        raise ValueError("empty payload")
    s += "=" * (-len(s) % 4)
    try:
        raw = base64.urlsafe_b64decode(s.encode("ascii"))
    except Exception as exc:
        raise ValueError(f"invalid payload encoding: {exc}")
    if len(raw) < 13:
        raise ValueError("payload too short")
    nonce, ct = raw[:12], raw[12:]
    try:
        pt = AES.new(key, AES.MODE_GCM, nonce=nonce).decrypt_and_verify(ct[:-16], ct[-16:])
    except Exception as exc:
        raise ValueError(f"gcm auth failed: {exc}")
    return json.loads(pt.decode("utf-8"))


# ───────────────── AES-256-CBC + HMAC-SHA256（crypto-js 兼容通道）─────────────────
# WHY 需要这条通道：crypto-js 不支持 GCM，而微信小程序普遍用 crypto-js。
# 采用教科书式 encrypt-then-MAC：先验签再解密，杜绝篡改与填充预言。
#
# 密钥派生（客户端用 CryptoJS.HmacSHA256 即可复现）：
#   enc_key = HMAC-SHA256(key = sessionKey, message = "enc")   → 32 字节
#   mac_key = HMAC-SHA256(key = sessionKey, message = "mac")   → 32 字节
#
# 报文：urlsafe_base64( iv(16) || ciphertext || tag(32) )
#   tag = HMAC-SHA256(mac_key, iv || ciphertext)
#   AES-256-CBC / PKCS#7 填充 / 每条消息随机 iv

import hashlib
import hmac as _hmac


def derive_cbc_hmac_keys(key: bytes) -> tuple[bytes, bytes]:
    """从 32 字节会话密钥派生 (enc_key, mac_key)"""
    enc_key = _hmac.new(key, b"enc", hashlib.sha256).digest()
    mac_key = _hmac.new(key, b"mac", hashlib.sha256).digest()
    return enc_key, mac_key


def encrypt_cbc_hmac(key: bytes, data: dict) -> str:
    """AES-256-CBC + HMAC-SHA256 加密 dict → urlsafe-base64(iv + ct + tag)"""
    from Crypto.Cipher import AES
    from Crypto.Random import get_random_bytes
    from Crypto.Util.Padding import pad

    enc_key, mac_key = derive_cbc_hmac_keys(key)
    iv = get_random_bytes(16)
    ct = AES.new(enc_key, AES.MODE_CBC, iv=iv).encrypt(
        pad(json.dumps(data).encode("utf-8"), AES.block_size)
    )
    tag = _hmac.new(mac_key, iv + ct, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(iv + ct + tag).decode("utf-8")


def decrypt_cbc_hmac(key: bytes, payload: str) -> dict:
    """AES-256-CBC + HMAC-SHA256 解密（先验签，失败抛 ValueError）"""
    from Crypto.Cipher import AES
    from Crypto.Util.Padding import unpad

    enc_key, mac_key = derive_cbc_hmac_keys(key)

    s = (payload or "").strip()
    if not s:
        raise ValueError("empty payload")
    s += "=" * (-len(s) % 4)
    try:
        raw = base64.urlsafe_b64decode(s.encode("ascii"))
    except Exception as exc:
        raise ValueError(f"invalid payload encoding: {exc}")
    if len(raw) < 16 + 16 + 32:
        raise ValueError("payload too short")

    iv, ct, tag = raw[:16], raw[16:-32], raw[-32:]
    expected = _hmac.new(mac_key, iv + ct, hashlib.sha256).digest()
    # 常量时间比较，防止时序侧信道
    if not _hmac.compare_digest(expected, tag):
        raise ValueError("hmac verify failed")
    try:
        pt = unpad(AES.new(enc_key, AES.MODE_CBC, iv=iv).decrypt(ct), AES.block_size)
    except Exception as exc:
        raise ValueError(f"cbc decrypt failed: {exc}")
    return json.loads(pt.decode("utf-8"))

