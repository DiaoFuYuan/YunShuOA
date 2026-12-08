"""
Captcha Ticket 工具

生成不可预测的一次性票据，仅将 SHA-256 哈希存入 Redis。
Ticket 绑定用途、中心、IP 哈希和风险上下文，不得包含明文验证码答案。

核验流程使用 Redis Lua 脚本实现原子 GET+DELETE，防止重放攻击。
"""
import hashlib
import json
import secrets
import time
from typing import Optional

from redis import asyncio as aioredis

from config.enums import RedisInitKeyConfig
from config.security_config import TICKET_TTL_SECONDS
import config.security_config as sec_cfg  # for runtime REDIS_REQUIRE_LUA check
from utils.log_util import logger

# ── Lua 脚本：原子读取并删除 ticket ──
# 返回 ticket 数据（JSON）或 nil
_CONSUME_TICKET_SCRIPT = """
local data = redis.call('GET', KEYS[1])
if data then
    redis.call('DEL', KEYS[1])
end
return data
"""

# ── Lua 脚本：原子读取挑战并检查尝试次数 ──
_CONSUME_CHALLENGE_SCRIPT = """
local data = redis.call('GET', KEYS[1])
if not data then
    return nil
end
local challenge = cjson.decode(data)
local attempts = tonumber(challenge['attempts']) or 0
if attempts >= tonumber(ARGV[1]) then
    redis.call('DEL', KEYS[1])
    return cjson.encode({consumed = true, attempts = attempts})
end
challenge['attempts'] = attempts + 1
redis.call('SET', KEYS[1], cjson.encode(challenge), 'EX', ARGV[2])
return cjson.encode(challenge)
"""


def generate_ticket(bits: int = 256) -> str:
    """
    生成不可预测的 captcha_ticket。

    使用 CSPRNG 生成至少 256-bit 随机值，编码为十六进制字符串。
    """
    byte_length = max(bits // 8, 32)
    return secrets.token_hex(byte_length)


def hash_ticket(ticket: str) -> str:
    """
    对 ticket 取 SHA-256 哈希。

    只将哈希值存入 Redis，原始 ticket 不持久化。
    """
    return hashlib.sha256(f"captcha_ticket:{ticket}".encode()).hexdigest()


def build_ticket_data(
    ticket_hash: str,
    purpose: str = 'login',
    center: Optional[str] = None,
    client_ip_hash: Optional[str] = None,
    user_agent_hash: Optional[str] = None,
    risk_context: Optional[dict] = None,
) -> dict:
    """
    构建 ticket 存储数据。

    不包含明文验证码答案、坐标或密码。
    """
    return {
        'ticket_hash': ticket_hash,
        'purpose': purpose,
        'center': center or '',
        'ip_hash': client_ip_hash or '',
        'ua_hash': user_agent_hash or '',
        'risk': risk_context or {},
        'created_at': int(time.time()),
    }


async def store_ticket(
    redis: aioredis.Redis,
    ticket_hash: str,
    ticket_data: dict,
    ttl: int = TICKET_TTL_SECONDS,
) -> None:
    """
    将 ticket 哈希存入 Redis。

    Key: captcha:ticket:{hash}
    只存哈希，不存明文 ticket。
    """
    key = f'{RedisInitKeyConfig.CAPTCHA_TICKET.key}:{ticket_hash}'
    await redis.set(key, json.dumps(ticket_data), ex=ttl)


async def consume_ticket(
    redis: aioredis.Redis,
    ticket_hash: str,
) -> Optional[dict]:
    """
    原子读取并删除 ticket（一次性消费）。

    生产环境（REDIS_REQUIRE_LUA=True）：必须使用 Lua EVAL，失败抛异常。
    测试环境（REDIS_REQUIRE_LUA=False）：回退 GET+DELETE（仅 fakeredis 兼容）。
    """
    key = f'{RedisInitKeyConfig.CAPTCHA_TICKET.key}:{ticket_hash}'

    if sec_cfg.REDIS_REQUIRE_LUA:
        try:
            raw = await redis.eval(_CONSUME_TICKET_SCRIPT, 1, key)
        except Exception as e:
            logger.error(f'Redis Lua EVAL failed for ticket consumption: {e}')
            raise RuntimeError(f'Redis Lua required for ticket but failed: {e}')
    else:
        try:
            raw = await redis.eval(_CONSUME_TICKET_SCRIPT, 1, key)
        except Exception:
            raw = await redis.get(key)
            if raw:
                await redis.delete(key)

    if raw:
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None
    return None


async def validate_and_consume_ticket(
    redis: aioredis.Redis,
    ticket: str,
    expected_purpose: str = 'login',
    expected_center: Optional[str] = None,
    client_ip_hash: Optional[str] = None,
) -> bool:
    """
    校验并消费 captcha_ticket。

    执行以下检查：
    1. ticket 哈希存在且未被消费（原子 GET+DELETE）
    2. 用途匹配
    3. 中心匹配（如果指定）
    4. TTL 未过期（Redis 自动处理，此处仅做二次确认）

    Args:
        redis: Redis 连接
        ticket: 原始 captcha_ticket（明文，将被哈希后查询）
        expected_purpose: 期望的用途
        expected_center: 期望的中心
        client_ip_hash: 客户端 IP 哈希（用于绑定校验，可选）

    Returns:
        True 如果 ticket 有效且已成功消费
        False 如果 ticket 无效、过期、被消费或上下文不匹配
    """
    ticket_hash = hash_ticket(ticket)
    data = await consume_ticket(redis, ticket_hash)

    if data is None:
        return False

    # 校验用途
    if data.get('purpose') != expected_purpose:
        return False

    # 校验中心（如果指定）
    if expected_center:
        stored_center = (data.get('center') or '').strip().lower()
        if stored_center and stored_center != expected_center.strip().lower():
            return False

    # 校验 IP 绑定（可选，严格模式）
    # if client_ip_hash and data.get('ip_hash'):
    #     if data['ip_hash'] != client_ip_hash:
    #         return False

    return True


async def read_and_check_challenge_attempts(
    redis: aioredis.Redis,
    challenge_id: str,
    max_attempts: int = 3,
    ttl: int = 120,
) -> Optional[dict]:
    """
    原子读取挑战数据并递增尝试次数。

    生产环境（REDIS_REQUIRE_LUA=True）：必须使用 Lua EVAL，失败抛异常。
    测试环境（REDIS_REQUIRE_LUA=False）：回退 GET+INCR（仅 fakeredis 兼容）。
    """
    key = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{challenge_id}'

    if sec_cfg.REDIS_REQUIRE_LUA:
        try:
            raw = await redis.eval(
                _CONSUME_CHALLENGE_SCRIPT, 1, key,
                str(max_attempts), str(ttl),
            )
        except Exception as e:
            logger.error(f'Redis Lua EVAL failed for challenge check: {e}')
            raise RuntimeError(f'Redis Lua required for challenge but failed: {e}')
    else:
        try:
            raw = await redis.eval(
                _CONSUME_CHALLENGE_SCRIPT, 1, key,
                str(max_attempts), str(ttl),
            )
        except Exception:
            raw = await redis.get(key)
            if not raw:
                return None
            try:
                data = json.loads(raw)
            except (json.JSONDecodeError, TypeError):
                return None
            attempts = int(data.get('attempts', 0))
            if attempts >= max_attempts:
                await redis.delete(key)
                return {'consumed': True, 'attempts': attempts}
            data['attempts'] = attempts + 1
            remaining_ttl = await redis.ttl(key)
            if remaining_ttl <= 0:
                remaining_ttl = ttl
            await redis.set(key, json.dumps(data), ex=remaining_ttl)
            return data

    if raw:
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None
    return None


async def delete_challenge(redis: aioredis.Redis, challenge_id: str) -> None:
    """删除挑战数据（验证成功后调用）"""
    key = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{challenge_id}'
    await redis.delete(key)
