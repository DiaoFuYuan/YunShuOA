"""
多维度 Redis 限流器

支持账号、IP+账号组合、IP 全局三个维度独立限流。
使用 Redis Lua 脚本保证原子操作（INCR + EXPIRE）。
账号封禁使用指数退避策略，防止固定锁定机制被恶意利用。

IP 和账号使用 HMAC-SHA256(keyed) 哈希保护，防止离线暴力枚举。
Redis Key 中不存储明文 IP 或手机号。

所有限流阈值从 config.security_config 读取。
"""
import hashlib
import hmac
import ipaddress
import os
import re
from typing import List, Optional, Tuple

from redis import asyncio as aioredis

from config.security_config import (
    ACCOUNT_FAILURE_THRESHOLD,
    ACCOUNT_FAILURE_WINDOW_SECONDS,
    ACCOUNT_BLOCK_BASE_SECONDS,
    ACCOUNT_BLOCK_MAX_SECONDS,
    IP_ACCOUNT_FAILURE_THRESHOLD,
    IP_ACCOUNT_FAILURE_WINDOW_SECONDS,
    IP_ACCOUNT_BLOCK_BASE_SECONDS,
    IP_GLOBAL_THRESHOLD,
    IP_GLOBAL_WINDOW_SECONDS,
    IP_GLOBAL_BLOCK_SECONDS,
    CAPTCHA_IMAGE_RATE_LIMIT,
    CAPTCHA_VERIFY_RATE_LIMIT,
    TRUSTED_PROXY_CIDRS,
    TRUSTED_PROXY_CHAIN_DEPTH,
)
import config.security_config as sec_cfg  # for runtime REDIS_REQUIRE_LUA check
from config.enums import RedisInitKeyConfig
from utils.log_util import logger

# ── Lua 脚本：原子 INCR + EXPIRE ──
# 如果 key 不存在，INCR 后设置 TTL；如果存在，仅 INCR。
# 返回当前计数。
_ATOMIC_INCR_SCRIPT = """
local current = redis.call('INCR', KEYS[1])
if current == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current
"""

# ── Lua 脚本：原子递增且返回计数 + TTL ──
_ATOMIC_INCR_WITH_TTL_SCRIPT = """
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if current == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
end
return {current, ttl}
"""

# ── Lua 脚本：检查封禁状态（带指数退避） ──
_CHECK_BLOCK_SCRIPT = """
local block_key = KEYS[1]
local consecutive_key = KEYS[2]
local blocked = redis.call('GET', block_key)
if blocked then
    local ttl = redis.call('TTL', block_key)
    return {1, ttl > 0 and ttl or 0}
end
return {0, 0}
"""


def _is_trusted_proxy(ip: str) -> bool:
    """
    检查 IP 是否精确匹配可信代理 CIDR 配置。

    注意：必须精确配置具体代理 IP（如 203.0.113.11/32），
    严禁使用 10.0.0.0/8 等宽泛私有网段。
    """
    if not ip or ip == 'unknown':
        return False
    try:
        addr = ipaddress.ip_address(ip)
        for cidr_str in TRUSTED_PROXY_CIDRS:
            network = ipaddress.ip_network(cidr_str, strict=False)
            if addr in network:
                return True
    except ValueError:
        pass
    return False


def _normalize_ip(ip: str) -> str:
    """
    IP 地址规范化。

    - IPv4: 保持点分十进制格式
    - IPv6: 压缩为规范格式（RFC 5952）
    - 非法值: 返回空字符串
    """
    if not ip or not isinstance(ip, str):
        return ''
    ip = ip.strip()
    if not ip:
        return ''
    try:
        addr = ipaddress.ip_address(ip)
        return str(addr)  # IPv6 自动压缩
    except ValueError:
        logger.warning(f'Invalid IP address rejected: {repr(ip)}')
        return ''


def _parse_xff_chain(x_forwarded_for: str, trusted_depth: int) -> Optional[str]:
    """
    按可信代理链深度解析 X-Forwarded-For。

    多级代理场景（CDN → Nginx → App）：
    - X-Forwarded-For: client, cdn_edge, nginx_lb
    - 从右向左数 trusted_depth 个 IP 是可信代理
    - 最左边的是真实客户端

    Args:
        x_forwarded_for: X-Forwarded-For 值
        trusted_depth: 可信代理链深度（默认 1）

    Returns:
        真实客户端 IP，或 None（解析失败）
    """
    parts = [p.strip() for p in x_forwarded_for.split(',')]
    parts = [p for p in parts if p]  # 过滤空值

    if not parts:
        return None

    # 如果代理链长度小于可信深度，取最左边
    if len(parts) <= trusted_depth:
        return _normalize_ip(parts[0])

    # 从右数 trusted_depth 个是代理，左边第一个是真实客户端
    client_idx = len(parts) - trusted_depth - 1
    if client_idx >= 0:
        return _normalize_ip(parts[client_idx])
    # 回退到最左边
    return _normalize_ip(parts[0])


def extract_client_ip(
    x_forwarded_for: Optional[str],
    x_real_ip: Optional[str],
    client_host: Optional[str],
    remote_addr: Optional[str] = None,
) -> str:
    """
    安全提取客户端真实 IP。

    安全策略（按优先级）：
    1. request.client.host 必须精确匹配 TRUSTED_PROXY_CIDRS 中的代理 IP
       → 只有匹配时才解析 X-Forwarded-For / X-Real-IP
    2. 不匹配 → 直接使用 request.client.host（直连 IP，不可伪造）
    3. 多级代理 → 按 TRUSTED_PROXY_CHAIN_DEPTH 从右解析
    4. 所有 IP 经过 normalize_ip 规范化
    5. 非法/空值 → 返回 'unknown'

    任何不满足以上条件的请求，其 X-Forwarded-For 头都被忽略。
    """
    direct_ip = _normalize_ip(client_host or remote_addr or '')

    if direct_ip and direct_ip != 'unknown' and _is_trusted_proxy(direct_ip):
        # 可信代理：解析 X-Forwarded-For
        if x_forwarded_for:
            client_ip = _parse_xff_chain(x_forwarded_for, TRUSTED_PROXY_CHAIN_DEPTH)
            if client_ip:
                return client_ip
        if x_real_ip:
            normalized = _normalize_ip(x_real_ip)
            if normalized:
                return normalized

    # 不可信来源或解析失败：只用直连 IP
    if direct_ip and direct_ip != 'unknown':
        return direct_ip

    return 'unknown'


# ── 带密钥 HMAC 哈希（防离线暴力枚举） ──
def _load_hash_key() -> bytes:
    """加载 HMAC 哈希密钥（仅服务端，永不传输）"""
    raw = os.getenv('RATE_LIMIT_HASH_KEY', '').strip()
    if not raw:
        # 生产启动时必须有；开发环境生成临时密钥
        import secrets
        raw = secrets.token_hex(32)
        logger.warning('RATE_LIMIT_HASH_KEY not set — using ephemeral key (restart invalidates all rate limits)')
    value = raw.strip().strip("'").strip('"')
    try:
        key = bytes.fromhex(value)
    except ValueError:
        key = hashlib.sha256(value.encode('utf-8')).digest()
    return key[:32]


_HASH_KEY: bytes = _load_hash_key()


def hash_ip(ip: str) -> str:
    """
    使用 HMAC-SHA256(keyed) 对 IP 做单向哈希。

    WHY: 普通 SHA-256 对 IPv4 不安全 — IPv4 空间仅 2^32，
    可以离线枚举所有 IP 并比对 Redis Key 中的哈希值，
    从而反推真实 IP。HMAC 带密钥后无法离线枚举。
    """
    return hmac.new(_HASH_KEY, f"ip:{ip}".encode(), hashlib.sha256).hexdigest()[:16]


def hash_account(account: str) -> str:
    """
    使用 HMAC-SHA256(keyed) 对账号做单向哈希。

    Redis Key 中不存储明文手机号或用户名。
    """
    normalized = account.strip().lower()
    return hmac.new(_HASH_KEY, f"account:{normalized}".encode(), hashlib.sha256).hexdigest()[:16]


class RateLimiter:
    """
    多维度登录限流器

    三个维度独立限制：
    1. 账号维度：同一账号的失败次数
    2. IP+账号组合：同一 IP 对同一账号的攻击
    3. IP 全局：单 IP 的大规模撞库

    使用 Redis Lua 脚本保证原子性，防止并发竞态。
    """

    @staticmethod
    async def _atomic_incr(redis: aioredis.Redis, key: str, ttl: int) -> int:
        """原子递增计数器，首次设置 TTL

        生产环境（REDIS_REQUIRE_LUA=True）：必须使用 Lua EVAL，失败则抛出异常。
        测试环境（REDIS_REQUIRE_LUA=False）：回退到 INCR+EXPIRE（fakeredis 兼容）。
        """
        if sec_cfg.REDIS_REQUIRE_LUA:
            try:
                result = await redis.eval(_ATOMIC_INCR_SCRIPT, 1, key, str(ttl))
                return int(result)
            except Exception as e:
                logger.error(f'Redis Lua EVAL failed for atomic INCR: {e}')
                raise RuntimeError(f'Redis Lua required but failed: {e}')
        # 测试/回退模式
        try:
            result = await redis.eval(_ATOMIC_INCR_SCRIPT, 1, key, str(ttl))
            return int(result)
        except Exception:
            current = await redis.incr(key)
            if current == 1:
                await redis.expire(key, ttl)
            return int(current)

    @classmethod
    async def _get_consecutive_blocks(cls, redis: aioredis.Redis, account: str) -> int:
        """获取账号连续封禁次数"""
        key = f'{RedisInitKeyConfig.ACCOUNT_CONSECUTIVE_BLOCKS.key}:{hash_account(account)}'
        val = await redis.get(key)
        return int(val) if val else 0

    @classmethod
    async def _increment_consecutive_blocks(cls, redis: aioredis.Redis, account: str) -> int:
        """递增连续封禁次数，返回新值"""
        key = f'{RedisInitKeyConfig.ACCOUNT_CONSECUTIVE_BLOCKS.key}:{hash_account(account)}'
        val = await redis.incr(key)
        # 设置较长的 TTL（封禁解除后保留一定时间）
        await redis.expire(key, ACCOUNT_BLOCK_MAX_SECONDS * 2)
        return int(val)

    @classmethod
    async def _reset_consecutive_blocks(cls, redis: aioredis.Redis, account: str):
        """重置连续封禁次数（登录成功后调用）"""
        key = f'{RedisInitKeyConfig.ACCOUNT_CONSECUTIVE_BLOCKS.key}:{hash_account(account)}'
        await redis.delete(key)

    @classmethod
    async def check_account_block(
        cls, redis: aioredis.Redis, account: str
    ) -> Tuple[bool, int]:
        """
        检查账号是否被封禁。

        Returns:
            (is_blocked, retry_after_seconds)
        """
        block_key = f'{RedisInitKeyConfig.ACCOUNT_BLOCK.key}:{hash_account(account)}'
        ttl = await redis.ttl(block_key)
        if ttl > 0:
            return True, ttl
        return False, 0

    @classmethod
    async def check_ip_account_block(
        cls, redis: aioredis.Redis, ip: str, account: str
    ) -> Tuple[bool, int]:
        """检查 IP+账号 组合是否被封禁"""
        ip_hash = hash_ip(ip)
        block_key = f'{RedisInitKeyConfig.IP_ACCOUNT_BLOCK.key}:{ip_hash}:{hash_account(account)}'
        ttl = await redis.ttl(block_key)
        if ttl > 0:
            return True, ttl
        return False, 0

    @classmethod
    async def check_ip_global_block(
        cls, redis: aioredis.Redis, ip: str
    ) -> Tuple[bool, int]:
        """检查 IP 是否被全局封禁"""
        ip_hash = hash_ip(ip)
        block_key = f'{RedisInitKeyConfig.IP_GLOBAL_BLOCK.key}:{ip_hash}'
        ttl = await redis.ttl(block_key)
        if ttl > 0:
            return True, ttl
        return False, 0

    @classmethod
    async def check_all_blocks(
        cls, redis: aioredis.Redis, ip: str, account: str
    ) -> Optional[Tuple[str, int]]:
        """
        检查所有维度的封禁状态。

        Returns:
            None 如果没有被封禁
            (dimension, retry_after_seconds) 如果被封禁
        """
        # IP 全局优先检查
        blocked, retry = await cls.check_ip_global_block(redis, ip)
        if blocked:
            return ('ip_global', retry)
        # IP+账号
        blocked, retry = await cls.check_ip_account_block(redis, ip, account)
        if blocked:
            return ('ip_account', retry)
        # 账号
        blocked, retry = await cls.check_account_block(redis, account)
        if blocked:
            return ('account', retry)
        return None

    @classmethod
    async def increment_account_failure(cls, redis: aioredis.Redis, account: str) -> Tuple[int, bool]:
        """
        原子递增账号失败计数，达到阈值自动封禁（指数退避）。

        Returns:
            (current_count, was_blocked)
        """
        key = f'{RedisInitKeyConfig.ACCOUNT_FAILURE.key}:{hash_account(account)}'
        count = await cls._atomic_incr(redis, key, ACCOUNT_FAILURE_WINDOW_SECONDS)

        if count >= ACCOUNT_FAILURE_THRESHOLD:
            # 计算指数退避封禁时间
            consecutive = await cls._increment_consecutive_blocks(redis, account)
            block_seconds = min(
                ACCOUNT_BLOCK_BASE_SECONDS * (2 ** (consecutive - 1)),
                ACCOUNT_BLOCK_MAX_SECONDS,
            )
            block_key = f'{RedisInitKeyConfig.ACCOUNT_BLOCK.key}:{hash_account(account)}'
            await redis.set(block_key, '1', ex=block_seconds)
            # 清除失败计数
            await redis.delete(key)
            return count, True
        return count, False

    @classmethod
    async def increment_ip_account_failure(
        cls, redis: aioredis.Redis, ip: str, account: str
    ) -> Tuple[int, bool]:
        """原子递增 IP+账号 组合失败计数"""
        ip_hash = hash_ip(ip)
        key = f'{RedisInitKeyConfig.IP_ACCOUNT_FAILURE.key}:{ip_hash}:{hash_account(account)}'
        count = await cls._atomic_incr(redis, key, IP_ACCOUNT_FAILURE_WINDOW_SECONDS)

        if count >= IP_ACCOUNT_FAILURE_THRESHOLD:
            block_key = f'{RedisInitKeyConfig.IP_ACCOUNT_BLOCK.key}:{ip_hash}:{hash_account(account)}'
            await redis.set(block_key, '1', ex=IP_ACCOUNT_BLOCK_BASE_SECONDS)
            await redis.delete(key)
            return count, True
        return count, False

    @classmethod
    async def increment_ip_global_failure(
        cls, redis: aioredis.Redis, ip: str
    ) -> Tuple[int, bool]:
        """原子递增 IP 全局失败计数"""
        ip_hash = hash_ip(ip)
        key = f'{RedisInitKeyConfig.IP_GLOBAL_FAILURE.key}:{ip_hash}'
        count = await cls._atomic_incr(redis, key, IP_GLOBAL_WINDOW_SECONDS)

        if count >= IP_GLOBAL_THRESHOLD:
            block_key = f'{RedisInitKeyConfig.IP_GLOBAL_BLOCK.key}:{ip_hash}'
            await redis.set(block_key, '1', ex=IP_GLOBAL_BLOCK_SECONDS)
            await redis.delete(key)
            return count, True
        return count, False

    @classmethod
    async def increment_all_failures(
        cls, redis: aioredis.Redis, ip: str, account: str
    ) -> dict:
        """
        登录失败时同时递增三个维度的失败计数。

        Returns:
            {'account': (count, blocked), 'ip_account': (count, blocked), 'ip_global': (count, blocked)}
        """
        results = {}
        results['ip_global'] = await cls.increment_ip_global_failure(redis, ip)
        results['ip_account'] = await cls.increment_ip_account_failure(redis, ip, account)
        results['account'] = await cls.increment_account_failure(redis, account)
        return results

    @classmethod
    async def reset_account_failures(cls, redis: aioredis.Redis, account: str):
        """重置账号失败计数（登录成功后调用，不跨维度重置）"""
        await redis.delete(f'{RedisInitKeyConfig.ACCOUNT_FAILURE.key}:{hash_account(account)}')
        await redis.delete(f'{RedisInitKeyConfig.ACCOUNT_BLOCK.key}:{hash_account(account)}')
        await cls._reset_consecutive_blocks(redis, account)

    @classmethod
    async def reset_ip_account_failures(cls, redis: aioredis.Redis, ip: str, account: str):
        """重置 IP+账号 组合失败计数"""
        ip_hash = hash_ip(ip)
        await redis.delete(f'{RedisInitKeyConfig.IP_ACCOUNT_FAILURE.key}:{ip_hash}:{hash_account(account)}')
        await redis.delete(f'{RedisInitKeyConfig.IP_ACCOUNT_BLOCK.key}:{ip_hash}:{hash_account(account)}')

    @classmethod
    async def reset_ip_global_failures(cls, redis: aioredis.Redis, ip: str):
        """重置 IP 全局失败计数（注意：不应在单用户登录成功后调用）"""
        ip_hash = hash_ip(ip)
        await redis.delete(f'{RedisInitKeyConfig.IP_GLOBAL_FAILURE.key}:{ip_hash}')
        await redis.delete(f'{RedisInitKeyConfig.IP_GLOBAL_BLOCK.key}:{ip_hash}')

    # ── 验证码接口限流 ──

    @classmethod
    async def check_captcha_image_rate_limit(
        cls, redis: aioredis.Redis, ip: str
    ) -> Tuple[bool, int]:
        """验证码图片接口频率限制（每分钟）"""
        ip_hash = hash_ip(ip)
        key = f'{RedisInitKeyConfig.CAPTCHA_RATE_LIMIT.key}:image:{ip_hash}'
        count = await cls._atomic_incr(redis, key, 60)
        if count > CAPTCHA_IMAGE_RATE_LIMIT:
            ttl = await redis.ttl(key)
            return True, max(ttl, 1)
        return False, 0

    @classmethod
    async def check_captcha_verify_rate_limit(
        cls, redis: aioredis.Redis, ip: str
    ) -> Tuple[bool, int]:
        """验证码校验接口频率限制（每分钟）"""
        ip_hash = hash_ip(ip)
        key = f'{RedisInitKeyConfig.CAPTCHA_RATE_LIMIT.key}:verify:{ip_hash}'
        count = await cls._atomic_incr(redis, key, 60)
        if count > CAPTCHA_VERIFY_RATE_LIMIT:
            ttl = await redis.ttl(key)
            return True, max(ttl, 1)
        return False, 0
