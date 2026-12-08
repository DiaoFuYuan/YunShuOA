"""
全局请求/响应加密中间件（ASGI 版本）
使用 AES-256-GCM 对请求体和响应体进行加密/解密

因为 BaseHTTPMiddleware 在处理异常响应时 response.body 可能为空，
改用纯 ASGI 中间件实现，直接从响应流中读取原始 JSON 并加密。

前端发送加密请求体格式：
{
    "encrypted": true,
    "data": "base64编码的加密数据"
}

后端返回加密响应体格式：
{
    "encrypted": true,
    "data": "base64编码的加密数据"
}
"""
import base64
import json
import os
import urllib.parse
from typing import Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from starlette.types import ASGIApp, Receive, Scope, Send

from config.enums import RedisInitKeyConfig
from config.security_config import SESSION_COOKIE_NAME
from utils.log_util import logger

# 不需要加密的路径前缀
# 仅公开认证接口和文档保持明文（前端需直接读取 token/公钥/验证码），
# 其余所有业务接口（/api/jk、/api/sc、/api/sys/system 等）启用 AES-256-GCM 传输加密。
# 前端 http.ts 已实现 AES-GCM 解密，自动检测 encrypted 字段。
_EXCLUDE_PATHS_BASE = [
    '/api/sys/login',
    '/api/sys/captchaImage',
    '/api/sys/captcha/verify',
    '/api/sys/register',
    '/api/sys/logout',
    '/api/sys/ping',
    '/api/sys/publicKey',
    '/api/sys/public/',       # 抽奖等公开接口
    '/api/sys/mfa/',
    # ── Session Cookie 鉴权接口（浏览器前端不使用 AES 共享密钥）──
    '/api/sys/getInfo',
    '/api/sys/getRouters',
    '/docs',
    '/redoc',
    '/openapi.json',
    '/health',
]

EXCLUDE_PATHS = []
for path in _EXCLUDE_PATHS_BASE:
    EXCLUDE_PATHS.append(path)
    EXCLUDE_PATHS.append(f'/prod-api{path}')
    EXCLUDE_PATHS.append(f'/dev-api{path}')

# 会话级加密开关头：持有会话密钥的客户端（sc 前端）携带，
# 无该头或会话无密钥时回退全局 AES_SECRET_KEY（jk/MobileMap/老客户端行为不变）
SESSION_ENCRYPTION_HEADER = 'x-session-encryption'
SESSION_STORE_PREFIX = f'{RedisInitKeyConfig.SESSION_STORE.key}:'


def _parse_session_id(headers: dict) -> Optional[str]:
    cookie = headers.get('cookie', '')
    for part in cookie.split(';'):
        name, _, value = part.strip().partition('=')
        if name == SESSION_COOKIE_NAME and value:
            return value.strip().strip('"')
    return None


async def _resolve_session_enc_key(app, headers: dict) -> Optional[bytes]:
    """从 Cookie 会话只读解析会话级 AES 密钥（无副作用，异常回退 None）。"""
    session_id = _parse_session_id(headers)
    if not session_id:
        return None
    try:
        raw = await app.state.redis.get(f'{SESSION_STORE_PREFIX}{session_id}')
        if not raw:
            return None
        data = json.loads(raw)
        enc_key_hex = data.get('enc_key')
        return bytes.fromhex(enc_key_hex) if enc_key_hex else None
    except Exception:
        return None


def _get_aes_key() -> bytes:
    """获取 AES 密钥"""
    raw = os.getenv('AES_SECRET_KEY')
    if not raw:
        raise RuntimeError('AES_SECRET_KEY is not set')
    value = raw.strip().strip("'").strip('"')
    try:
        key = bytes.fromhex(value)
    except ValueError:
        import hashlib
        key = hashlib.sha256(value.encode('utf-8')).digest()
    if len(key) < 32:
        import hashlib
        key = hashlib.sha256(key).digest()
    return key[:32]


def encrypt_data(plaintext: str, key: Optional[bytes] = None) -> str:
    """加密数据，返回 base64 编码的密文"""
    key = key or _get_aes_key()
    nonce = os.urandom(12)
    aesgcm = AESGCM(key)
    ciphertext = aesgcm.encrypt(nonce, plaintext.encode('utf-8'), None)
    combined = nonce + ciphertext
    return base64.urlsafe_b64encode(combined).decode('ascii')


def decrypt_data(encrypted: str, key: Optional[bytes] = None) -> str:
    """解密 base64 编码的密文"""
    key = key or _get_aes_key()
    s = (encrypted or '').strip()
    if not s:
        raise ValueError('Invalid encrypted data')
    s = s + ('=' * (-len(s) % 4))
    try:
        raw = base64.urlsafe_b64decode(s.encode('ascii'))
    except Exception:
        raise ValueError('Invalid encrypted data encoding')
    if len(raw) < 13:
        raise ValueError('Invalid encrypted data length')
    nonce = raw[:12]
    ciphertext = raw[12:]
    aesgcm = AESGCM(key)
    try:
        plaintext = aesgcm.decrypt(nonce, ciphertext, None)
    except Exception:
        raise ValueError('Decryption failed')
    return plaintext.decode('utf-8')


def _should_encrypt(path: str) -> bool:
    """判断该路径是否需要加密"""
    # 剥离可能重复的 root_path 前缀（ASGI scope 可能带多个 /prod-api）
    import os
    root_path = os.getenv('APP_ROOT_PATH', '').rstrip('/')
    if root_path:
        while path.startswith(root_path + root_path):
            path = path[len(root_path):]
    for exclude_path in EXCLUDE_PATHS:
        if path.startswith(exclude_path):
            return False
    return True


class EncryptionMiddleware:
    """
    全局加密中间件 - 强制加密模式（纯 ASGI）

    功能：
    1. 解密前端发送的加密请求体（POST/PUT/PATCH）
    2. 加密后端返回的 JSON 响应体（所有业务接口）

    加密策略：
    - 排除列表外的所有接口都强制加密
    - 前端通过 X-Skip-Encryption: true 跳过加密
    - 请求头 X-Encrypted: true 标识请求体已加密
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope['type'] != 'http':
            await self.app(scope, receive, send)
            return

        path = scope.get('path', '')
        method = scope.get('method', '')

        # 解析请求头（提前到排除列表检查之前，保证请求解密不受排除列表影响）
        headers = {}
        for k, v in scope.get('headers', []):
            headers[k.decode('latin-1').lower()] = v.decode('latin-1')

        skip_encryption = headers.get('x-skip-encryption', '').lower() == 'true'
        is_request_encrypted = headers.get('x-encrypted', '').lower() == 'true'

        # 会话级加密开关：客户端持有会话密钥时携带，优先用会话密钥加解密；
        # 无开关或会话无密钥时回退全局 AES_SECRET_KEY（jk/MobileMap/老客户端不变）
        session_key = None
        if headers.get(SESSION_ENCRYPTION_HEADER, '').lower() == 'true':
            session_key = await _resolve_session_enc_key(scope['app'], headers)

        # 请求体解密：不受排除列表限制，只要客户端声明已加密就解密
        if is_request_encrypted and method in ('POST', 'PUT', 'PATCH'):
            receive = await self._decrypt_request(receive, session_key)

        # 排除列表中的接口：跳过响应加密，但请求解密已在上面完成
        if not _should_encrypt(path):
            await self.app(scope, receive, send)
            return

        # 只有 application/json 响应需要整体加密，必须缓冲后再替换 body；
        # 其余响应（视频 / 图片 / 附件 / SSE 等）必须立即透传（流式下发）。
        # WHY: 原实现无条件缓冲整个 body 且不先发 http.response.start，
        #      浏览器 <video> 要等文件全部收完才拿到响应头 → 无法边下边播。
        response_body_chunks = []
        response_status = 200
        response_content_type = ''
        response_headers = []
        passthrough = False

        async def send_wrapper(message):
            nonlocal response_status, response_content_type, response_body_chunks, response_headers, passthrough

            if message['type'] == 'http.response.start':
                response_status = message.get('status', 200)
                response_headers = list(message.get('headers', []))
                for k, v in response_headers:
                    if k.decode('latin-1').lower() == 'content-type':
                        response_content_type = v.decode('latin-1')

                if skip_encryption or 'application/json' not in response_content_type:
                    # 非 JSON / 客户端要求跳过加密：不缓冲，立即开始下发
                    passthrough = True
                    await send(message)
                # JSON：暂不发送 start，等 body 收集完后加密再一起发送

            elif message['type'] == 'http.response.body':
                if passthrough:
                    await send(message)
                    return

                response_body_chunks.append(message.get('body', b''))

                if not message.get('more_body', False):
                    try:
                        raw_body = b''.join(response_body_chunks).decode('utf-8')
                        encrypted_data = encrypt_data(raw_body, session_key)
                        encrypted_body = json.dumps({
                            'encrypted': True,
                            'data': encrypted_data
                        }).encode('utf-8')

                        new_headers = [(k, v) for k, v in response_headers
                                       if k.decode('latin-1').lower() != 'content-length']
                        new_headers.append((b'x-encrypted', b'true'))
                        new_headers.append((b'content-type', b'application/json'))
                        new_headers.append((b'content-length', str(len(encrypted_body)).encode()))

                        await send({'type': 'http.response.start', 'status': response_status, 'headers': new_headers})
                        await send({'type': 'http.response.body', 'body': encrypted_body, 'more_body': False})
                    except Exception as e:
                        logger.error(f'响应加密失败: {path} - {e}')
                        await send({'type': 'http.response.start', 'status': response_status, 'headers': response_headers})
                        last = len(response_body_chunks) - 1
                        for idx, chunk in enumerate(response_body_chunks):
                            await send({'type': 'http.response.body', 'body': chunk, 'more_body': idx < last})
            else:
                await send(message)

        await self.app(scope, receive, send_wrapper)

    async def _decrypt_request(self, receive: Receive, session_key: Optional[bytes] = None) -> Receive:
        """解密加密的请求体，返回新的 receive 函数（优先会话密钥，失败回退全局密钥）"""
        # 读取完整请求体
        body_chunks = []
        more_body = True
        while more_body:
            message = await receive()
            if message['type'] == 'http.request':
                body_chunks.append(message.get('body', b''))
                more_body = message.get('more_body', False)

        raw_body = b''.join(body_chunks)

        # 解密：会话密钥优先，失败回退全局密钥；两者都不适用则保持原样
        try:
            wrapper = json.loads(raw_body)
            if wrapper.get('encrypted') and wrapper.get('data'):
                if session_key:
                    try:
                        decrypted = decrypt_data(wrapper['data'], session_key).encode('utf-8')
                    except Exception:
                        decrypted = decrypt_data(wrapper['data']).encode('utf-8')
                else:
                    decrypted = decrypt_data(wrapper['data']).encode('utf-8')
            else:
                decrypted = raw_body
        except Exception:
            decrypted = raw_body

        # 返回新的 receive 函数，让下游读到解密后的数据
        sent = False

        async def new_receive():
            nonlocal sent
            if sent:
                return {'type': 'http.request', 'body': b'', 'more_body': False}
            sent = True
            return {'type': 'http.request', 'body': decrypted, 'more_body': False}

        return new_receive
