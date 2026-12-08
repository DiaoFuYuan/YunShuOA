import base64
import hashlib
import hmac
import os
import re
import secrets
from datetime import datetime, timezone
from typing import Any, Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException, Request
from utils.log_util import logger


def _resolve_aes_key() -> bytes:
    raw = os.getenv('AES_SECRET_KEY')
    if not raw:
        raise RuntimeError('AES_SECRET_KEY is not set in environment/.env')
    value = raw.strip().strip("'").strip('"')
    try:
        key = bytes.fromhex(value)
    except ValueError:
        key = hashlib.sha256(value.encode('utf-8')).digest()
    if len(key) < 32:
        key = hashlib.sha256(key).digest()
    return key[:32]


def _resolve_signature_secret() -> bytes:
    raw = os.getenv('SIGNATURE_SECRET_KEY')
    if not raw:
        raise RuntimeError('SIGNATURE_SECRET_KEY is not set in environment/.env')
    return raw.strip().strip("'").strip('"').encode('utf-8')


AES_SECRET_BYTES = _resolve_aes_key()
SIGNATURE_SECRET_BYTES = _resolve_signature_secret()

LOGIN_NONCE_PREFIX = 'login_nonce:'
LOGIN_IP_FAILURE_PREFIX = 'login_ip_failure:'
LOGIN_IP_BLOCK_PREFIX = 'login_ip_block:'
IP_BLOCK_DURATION_SECONDS = 600
IP_FAILURE_THRESHOLD = 10
IP_FAILURE_WINDOW_SECONDS = 300
NONCE_TTL_SECONDS = 300
NONCE_TIMESTAMP_WINDOW_SECONDS = 300


def encrypt_password(plaintext: str) -> str:
    nonce = os.urandom(12)
    aesgcm = AESGCM(AES_SECRET_BYTES)
    ciphertext = aesgcm.encrypt(nonce, plaintext.encode('utf-8'), None)
    combined = nonce + ciphertext
    return base64.urlsafe_b64encode(combined).decode('ascii')


def decrypt_password(encrypted: str) -> str:
    s = (encrypted or '').strip()
    if not s:
        raise HTTPException(status_code=400, detail='Invalid encrypted password encoding')
    s = s + ('=' * (-len(s) % 4))
    try:
        raw = base64.urlsafe_b64decode(s.encode('ascii'))
    except Exception:
        raise HTTPException(status_code=400, detail='Invalid encrypted password encoding')
    if len(raw) < 13:
        raise HTTPException(status_code=400, detail='Invalid encrypted password')
    nonce = raw[:12]
    ciphertext = raw[12:]
    aesgcm = AESGCM(AES_SECRET_BYTES)
    try:
        plaintext = aesgcm.decrypt(nonce, ciphertext, None)
    except Exception:
        raise HTTPException(status_code=400, detail='Password decryption failed')
    return plaintext.decode('utf-8')


def generate_nonce(length: int = 32) -> str:
    return secrets.token_hex(length // 2)


def compute_signature(method: str, path: str, nonce: str, timestamp: str) -> str:
    message = f'{method.upper()}|{path}|{nonce}|{timestamp}'
    return hmac.new(
        SIGNATURE_SECRET_BYTES,
        message.encode('utf-8'),
        hashlib.sha256,
    ).hexdigest()


def compute_signature_without_path(method: str, nonce: str, timestamp: str) -> str:
    message = f'{method.upper()}|{nonce}|{timestamp}'
    return hmac.new(
        SIGNATURE_SECRET_BYTES,
        message.encode('utf-8'),
        hashlib.sha256,
    ).hexdigest()


async def _extract_nonce_fields(request: Request) -> dict[str, Optional[str]]:
    nonce: Optional[str] = request.headers.get('X-Nonce')
    timestamp: Optional[str] = request.headers.get('X-Timestamp')
    signature: Optional[str] = request.headers.get('X-Signature')

    if nonce and timestamp and signature:
        return {'nonce': nonce, 'timestamp': timestamp, 'signature': signature}

    nonce = nonce or request.query_params.get('nonce')
    timestamp = timestamp or request.query_params.get('timestamp')
    signature = signature or request.query_params.get('signature')

    if nonce and timestamp and signature:
        return {'nonce': nonce, 'timestamp': timestamp, 'signature': signature}

    content_type = (request.headers.get('content-type') or '').lower()

    body_obj: Any = None
    if 'application/json' in content_type:
        try:
            body_obj = await request.json()
        except Exception:
            body_obj = None
    else:
        try:
            body_obj = await request.form()
        except Exception:
            body_obj = None

    if isinstance(body_obj, dict):
        nonce = nonce or (body_obj.get('nonce') if body_obj else None)
        timestamp = timestamp or (body_obj.get('timestamp') if body_obj else None)
        signature = signature or (body_obj.get('signature') if body_obj else None)

    return {'nonce': nonce, 'timestamp': timestamp, 'signature': signature}


async def verify_nonce_signature(
    request: Request,
) -> None:
    fields = await _extract_nonce_fields(request)
    nonce = fields.get('nonce')
    timestamp = fields.get('timestamp')
    signature = fields.get('signature')

    if not nonce or not timestamp or not signature:
        logger.warning(
            f'security headers missing: method={request.method} path={request.url.path} '
            f'has_nonce={bool(nonce)} has_ts={bool(timestamp)} has_sig={bool(signature)}'
        )
        raise HTTPException(status_code=403, detail='Missing security headers')

    try:
        ts = int(timestamp)
    except (ValueError, TypeError):
        raise HTTPException(status_code=403, detail='Invalid timestamp')

    now = datetime.now(tz=timezone.utc)
    req_time = datetime.fromtimestamp(ts / 1000.0, tz=timezone.utc)
    diff = abs((now - req_time).total_seconds())
    if diff > NONCE_TIMESTAMP_WINDOW_SECONDS:
        raise HTTPException(status_code=403, detail='Timestamp out of range')

    def _normalize_path(path: str) -> str:
        if not path:
            return '/'
        p = path.strip()
        if not p:
            return '/'
        if not p.startswith('/'):
            p = '/' + p
        p = re.sub(r'/+', '/', p)
        if len(p) > 1:
            p = p.rstrip('/')
        return p or '/'

    raw_path = _normalize_path(request.url.path or '/')

    root_path = _normalize_path((request.scope.get('root_path') or '').strip())
    xfp = _normalize_path((request.headers.get('x-forwarded-prefix') or '').strip())

    prefixes: set[str] = {
        _normalize_path('/dash-api'),
        _normalize_path('/dev-api'),
        _normalize_path('/prod-api'),
    }
    if root_path and root_path != '/':
        prefixes.add(root_path)
    if xfp and xfp != '/':
        prefixes.add(xfp)

    base_paths: set[str] = {raw_path}
    for pref in prefixes:
        if raw_path == pref:
            base_paths.add('/')
            base_paths.add('')
        elif raw_path.startswith(pref + '/'):
            base_paths.add(_normalize_path(raw_path[len(pref) :]) or '/')

    candidates: set[str] = set()
    for p in base_paths:
        np = _normalize_path(p)
        candidates.add(np)
        if np != '/':
            candidates.add(np.lstrip('/'))

    for base in list(candidates):
        if not base:
            continue
        if base.startswith('/'):
            for pref in prefixes:
                prefixed = _normalize_path(pref + base)
                candidates.add(prefixed)
                if prefixed != '/':
                    candidates.add(prefixed.lstrip('/'))

    if raw_path == '/':
        for pref in prefixes:
            candidates.add(pref)
            if pref != '/':
                candidates.add(pref.lstrip('/'))

    sig_ok = False
    for path in candidates:
        expected = compute_signature(request.method, path, nonce, timestamp)
        if hmac.compare_digest(expected, signature):
            sig_ok = True
            break
    if not sig_ok:
        expected_no_path = compute_signature_without_path(request.method, nonce, timestamp)
        if hmac.compare_digest(expected_no_path, signature):
            logger.warning(
                f'signature verified without path: method={request.method} path={raw_path} host={request.headers.get("host")}'
            )
        else:
            sample_candidates = sorted(list(candidates))[:12]
            computed_samples = []
            for p in sample_candidates:
                computed_samples.append(f'{p}:{compute_signature(request.method, p, nonce, timestamp)[:12]}')
            logger.warning(
                'invalid signature: '
                f'method={request.method} path={raw_path} root_path={request.scope.get("root_path")} '
                f'host={request.headers.get("host")} xfp={request.headers.get("x-forwarded-prefix")} '
                f'nonce={nonce[:8]} ts={timestamp} sig={signature[:12]} '
                f'candidates={sample_candidates} computed={computed_samples} no_path={expected_no_path[:12]}'
            )
            raise HTTPException(status_code=403, detail='Invalid signature')

    redis = request.app.state.redis
    if redis:
        nonce_key = f'{LOGIN_NONCE_PREFIX}{nonce}'
        exists = await redis.get(nonce_key)
        if exists:
            raise HTTPException(status_code=403, detail='Nonce already used')
        await redis.set(nonce_key, '1', ex=NONCE_TTL_SECONDS)


async def check_login_ip_rate_limit(request: Request) -> None:
    ip = _extract_client_ip(request)
    redis = request.app.state.redis
    if not redis:
        return

    block_key = f'{LOGIN_IP_BLOCK_PREFIX}{ip}'
    blocked = await redis.get(block_key)
    if blocked:
        raise HTTPException(status_code=429, detail='Too many login attempts, IP temporarily blocked')

    failure_key = f'{LOGIN_IP_FAILURE_PREFIX}{ip}'
    current = await redis.get(failure_key)
    count = int(current) + 1 if current else 1
    if count >= IP_FAILURE_THRESHOLD:
        await redis.set(block_key, '1', ex=IP_BLOCK_DURATION_SECONDS)
        await redis.delete(failure_key)
        raise HTTPException(status_code=429, detail='Too many login attempts, IP temporarily blocked')
    elif count == 1:
        await redis.set(failure_key, '1', ex=IP_FAILURE_WINDOW_SECONDS)
    else:
        await redis.incr(failure_key)


async def increment_login_failure(request: Request) -> None:
    ip = _extract_client_ip(request)
    redis = request.app.state.redis
    if not redis:
        return
    failure_key = f'{LOGIN_IP_FAILURE_PREFIX}{ip}'
    current = await redis.get(failure_key)
    if current:
        await redis.incr(failure_key)
    else:
        await redis.set(failure_key, '1', ex=IP_FAILURE_WINDOW_SECONDS)


async def reset_login_failure(request: Request) -> None:
    ip = _extract_client_ip(request)
    redis = request.app.state.redis
    if not redis:
        return
    await redis.delete(f'{LOGIN_IP_FAILURE_PREFIX}{ip}')
    await redis.delete(f'{LOGIN_IP_BLOCK_PREFIX}{ip}')


def _extract_client_ip(request: Request) -> str:
    xff = request.headers.get('X-Forwarded-For')
    if xff:
        ip = xff.split(',')[0].strip()
        if ip:
            return ip
    xri = request.headers.get('X-Real-IP')
    if xri:
        return xri.strip()
    if request.client:
        return request.client.host or 'unknown'
    return 'unknown'
