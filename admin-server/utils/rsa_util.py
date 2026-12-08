"""
RSA 非对称密码加密模块

WHY: 前端 AES Key 写在 .env 编译进 JS bundle，反编译后可提取并伪造密码。
     改用 RSA 非对称加密：
     - 私钥只存服务端（环境变量/文件），永不传输
     - 公钥通过 /api/sys/publicKey 下发给前端
     - 前端用公钥加密密码，只有服务端私钥能解密

方案对比 Functions_web:
     - Functions_web 用 PKCS#1 v1.5（兼容小程序 jsencrypt）
     - Dash-FastAPI-Admin 用 RSA-OAEP SHA-256（Web Crypto API 原生支持，更安全）

兼容性:
     - 旧 AES-GCM 方案保留作为兜底（X-Password-Encrypted header）
     - 新 RSA 方案用 password_cipher + kid 字段
"""
import base64
import hashlib
import os
from datetime import datetime, timedelta
from typing import Optional

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.backends import default_backend
from fastapi import HTTPException

from utils.log_util import logger

# ── 项目根目录 ──
BACKEND_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ── 模块级 RSA 密钥缓存 ──
_rsa_private_key: Optional[rsa.RSAPrivateKey] = None
_rsa_public_key_pem: Optional[str] = None
_rsa_kid: Optional[str] = None
_rsa_key_expires_at: Optional[datetime] = None

# 密钥轮换周期（天）
RSA_KEY_ROTATION_DAYS = int(os.getenv("RSA_KEY_ROTATION_DAYS", "90"))


def _load_or_generate_rsa_keys():
    """加载或生成 RSA 密钥对

    优先级:
    1. 环境变量 RSA_PRIVATE_KEY_PEM
    2. 文件 keys/rsa_private.pem
    3. 自动生成 2048 位密钥对
    """
    global _rsa_private_key, _rsa_public_key_pem, _rsa_kid, _rsa_key_expires_at

    private_pem = os.getenv("RSA_PRIVATE_KEY_PEM", "").strip()

    if not private_pem:
        key_file = os.path.join(BACKEND_ROOT, "keys", "rsa_private.pem")
        if os.path.isfile(key_file):
            with open(key_file, "rb") as f:
                private_pem = f.read().decode("utf-8").strip()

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
        logger.warning("未配置 RSA 私钥，自动生成 2048 位密钥对（生产环境建议手动配置）")
        _rsa_private_key = rsa.generate_private_key(
            public_exponent=65537,
            key_size=2048,
            backend=default_backend(),
        )

    # 导出公钥 PEM
    public_key = _rsa_private_key.public_key()
    _rsa_public_key_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")

    # kid: 基于公钥 DER 指纹
    pub_der = public_key.public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    _rsa_kid = f"rsa-{hashlib.sha256(pub_der).hexdigest()[:16]}"

    _rsa_key_expires_at = datetime.utcnow() + timedelta(days=RSA_KEY_ROTATION_DAYS)
    logger.info("RSA 密钥对已就绪 kid=%s expires=%s", _rsa_kid, _rsa_key_expires_at)


# 模块加载时初始化
try:
    _load_or_generate_rsa_keys()
except Exception as e:
    logger.error("RSA 密钥初始化失败: %s", e)


def get_public_key_info() -> dict:
    """返回当前活跃的 RSA 公钥信息

    Returns:
        {kid, public_key, alg, expires_at}
    """
    if not _rsa_public_key_pem or not _rsa_kid:
        raise HTTPException(status_code=500, detail="RSA keys not available")

    pem = _rsa_public_key_pem.strip()
    return {
        "kid": _rsa_kid,
        "public_key": pem,
        "alg": "RSA-OAEP-256",
        "expires_at": _rsa_key_expires_at.strftime("%Y-%m-%dT%H:%M:%SZ")
        if _rsa_key_expires_at
        else None,
    }


def rsa_decrypt_password(password_cipher: str, kid: Optional[str] = None) -> str:
    """使用 RSA 私钥解密密码（OAEP + SHA-256 padding）

    Args:
        password_cipher: Base64 编码的 RSA 密文
        kid: 密钥 ID，用于校验前端公钥是否与服务端私钥配对

    Returns:
        解密后的明文密码

    Raises:
        HTTPException 400: 解密失败或密钥过期
        HTTPException 500: 私钥不可用
    """
    if not _rsa_private_key:
        raise HTTPException(status_code=500, detail="RSA private key not available")

    # 校验 kid
    if kid and _rsa_kid and kid != _rsa_kid:
        raise HTTPException(
            status_code=400,
            detail="RSA public key expired, please refresh /api/sys/publicKey",
        )

    # 解码密文（兼容标准 Base64 和 URL Safe Base64）
    s = (password_cipher or "").strip()
    if not s:
        raise HTTPException(status_code=400, detail="Empty password cipher")

    try:
        raw = base64.b64decode(s.encode("ascii"))
    except Exception:
        try:
            s_padded = s + ("=" * (-len(s) % 4))
            raw = base64.urlsafe_b64decode(s_padded.encode("ascii"))
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid password cipher encoding")

    # RSA-OAEP + SHA-256 解密
    try:
        plaintext = _rsa_private_key.decrypt(
            raw,
            padding.OAEP(
                mgf=padding.MGF1(algorithm=hashes.SHA256()),
                algorithm=hashes.SHA256(),
                label=None,
            ),
        )
        return plaintext.decode("utf-8")
    except Exception as e:
        logger.warning("RSA password decryption failed: %s", e)
        raise HTTPException(status_code=400, detail="Password decryption failed")
