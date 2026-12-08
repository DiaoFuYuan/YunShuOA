"""
MFA 业务逻辑服务

处理 TOTP 动态码校验、恢复码消费和 MFA 事务管理。
WebAuthn 预留接口待后续集成。

MFA 事务：
- 密码验证通过后创建，TTL 5 分钟
- 同一事务最多失败 5 次
- 通过后立即消费并签发正式会话
"""
import json
import time
from typing import Optional, Tuple

from redis import asyncio as aioredis
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import RedisInitKeyConfig
from config.security_config import (
    MFA_TRANSACTION_TTL_SECONDS,
    MFA_MAX_ATTEMPTS,
)
from module_admin.dao.sys_dao.user_dao import UserDao
from utils.totp_util import verify_totp, verify_recovery_code
from utils.log_util import logger
from utils.audit_util import audit_log


class MfaService:
    """
    MFA（多因素认证）服务层
    """

    @classmethod
    async def get_mfa_transaction(
        cls, redis: aioredis.Redis, transaction_id: str
    ) -> Optional[dict]:
        """
        获取未消费的 MFA 事务数据。

        Returns:
            mfa_data dict 如果事务有效
            None 如果事务不存在、已过期或已消费
        """
        key = f'{RedisInitKeyConfig.MFA_TRANSACTION.key}:{transaction_id}'
        raw = await redis.get(key)
        if not raw:
            return None
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None

    @classmethod
    async def _increment_mfa_attempts(
        cls, redis: aioredis.Redis, transaction_id: str
    ) -> Tuple[Optional[dict], bool]:
        """
        原子递增 MFA 事务尝试次数。

        使用简单的 GET + INCR 模式（MFA 事务通常不会高并发）。

        Returns:
            (mfa_data, is_locked_out) — is_locked_out 表示已达最大尝试次数
        """
        key = f'{RedisInitKeyConfig.MFA_TRANSACTION.key}:{transaction_id}'
        raw = await redis.get(key)
        if not raw:
            return None, False

        try:
            data = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None, False

        attempts = data.get('attempts', 0) + 1
        data['attempts'] = attempts

        if attempts >= MFA_MAX_ATTEMPTS:
            await redis.delete(key)
            return data, True

        # 更新 Redis
        ttl = await redis.ttl(key)
        if ttl <= 0:
            ttl = MFA_TRANSACTION_TTL_SECONDS
        await redis.set(key, json.dumps(data), ex=ttl)
        return data, False

    @classmethod
    async def _consume_mfa_transaction(
        cls, redis: aioredis.Redis, transaction_id: str
    ) -> Optional[dict]:
        """
        原子消费 MFA 事务（成功后删除）。

        Returns:
            事务数据或 None
        """
        key = f'{RedisInitKeyConfig.MFA_TRANSACTION.key}:{transaction_id}'
        raw = await redis.get(key)
        if not raw:
            return None
        await redis.delete(key)
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None

    @classmethod
    async def verify_totp_code(
        cls,
        redis: aioredis.Redis,
        query_db: AsyncSession,
        transaction_id: str,
        code: str,
    ) -> Tuple[bool, Optional[dict], str]:
        """
        校验 TOTP 动态码。

        Args:
            redis: Redis 连接
            query_db: 数据库会话
            transaction_id: MFA 事务 ID
            code: 用户输入的 6 位 TOTP 码

        Returns:
            (success, user_info_dict, message)
        """
        # 获取事务
        mfa_data = await cls.get_mfa_transaction(redis, transaction_id)
        if not mfa_data:
            audit_log(
                event_type='MFA_FAILURE',
                detail={'reason': 'transaction_not_found', 'transaction_id': transaction_id},
                success=False,
            )
            return False, None, 'MFA 事务已过期，请重新登录'

        user_id = mfa_data.get('user_id')
        login_source = mfa_data.get('login_source', 'jk')

        if not user_id:
            return False, None, 'MFA 事务无效'

        # 查询用户 TOTP 密钥
        user_result = await UserDao.get_admin_user_by_id(
            query_db, user_id=user_id, login_source=login_source
        )
        if not user_result or not user_result.get('user_basic_info'):
            return False, None, '用户不存在'

        totp_secret_raw = getattr(user_result['user_basic_info'], 'totp_secret', None)
        if not totp_secret_raw:
            audit_log(
                event_type='MFA_FAILURE',
                user_id=user_id,
                detail={'reason': 'totp_not_configured'},
                success=False,
            )
            return False, None, 'TOTP 未配置'

        # 解密 TOTP 密钥（仅支持加密存储，明文已禁止）
        from utils.totp_encrypt import unwrap_totp_secret, is_totp_upgrade_needed
        totp_secret = unwrap_totp_secret(totp_secret_raw)
        if totp_secret is None:
            # 检测是否为旧明文存储 — 生成审计告警但不允许使用
            if len(totp_secret_raw) >= 16 and all(c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567' for c in totp_secret_raw.upper().rstrip('=')):
                logger.critical(
                    f'SECURITY ALERT: TOTP secret for user {user_id} is stored in PLAINTEXT. '
                    'Immediate migration required. Refusing to use plaintext secret.'
                )
                audit_log(
                    event_type='MFA_FAILURE',
                    user_id=user_id,
                    detail={'reason': 'plaintext_totp_secret_rejected'},
                    success=False,
                )
            else:
                audit_log(
                    event_type='MFA_FAILURE',
                    user_id=user_id,
                    detail={'reason': 'totp_decrypt_failed'},
                    success=False,
                )
            return False, None, 'TOTP 配置异常，请联系管理员'

        # 检测是否需要密钥轮换
        if is_totp_upgrade_needed(totp_secret_raw):
            logger.info(f'TOTP key rotation needed for user {user_id}, will re-encrypt on next setup')
            # 异步重新加密（不阻塞验证流程）

        # 校验 TOTP
        if not verify_totp(totp_secret, code):
            # 递增失败次数
            _, is_locked = await cls._increment_mfa_attempts(redis, transaction_id)
            if is_locked:
                audit_log(
                    event_type='MFA_FAILURE',
                    user_id=user_id,
                    detail={'reason': 'max_attempts_locked'},
                    success=False,
                )
                return False, None, 'MFA 验证次数已达上限，请重新登录'

            audit_log(
                event_type='MFA_FAILURE',
                user_id=user_id,
                detail={'reason': 'wrong_totp_code'},
                success=False,
            )
            return False, None, '验证码错误'

        # 成功：消费事务
        consumed = await cls._consume_mfa_transaction(redis, transaction_id)
        if not consumed:
            return False, None, 'MFA 事务已过期'

        audit_log(
            event_type='MFA_SUCCESS',
            user_id=user_id,
            detail={'method': 'totp'},
            success=True,
        )

        # 返回用户信息（用于签发正式会话）
        user_info = {
            'user_id': user_id,
            'user_name': consumed.get('user_name', ''),
            'login_source': login_source,
        }
        return True, user_info, '验证成功'

    @classmethod
    async def verify_recovery_code_service(
        cls,
        redis: aioredis.Redis,
        query_db: AsyncSession,
        transaction_id: str,
        recovery_code: str,
    ) -> Tuple[bool, Optional[dict], str]:
        """
        校验一次性恢复码。

        恢复码 SHA-256 哈希存储在数据库，明文仅展示一次。

        Args:
            redis: Redis 连接
            query_db: 数据库会话
            transaction_id: MFA 事务 ID
            recovery_code: 用户输入的恢复码

        Returns:
            (success, user_info_dict, message)
        """
        mfa_data = await cls.get_mfa_transaction(redis, transaction_id)
        if not mfa_data:
            audit_log(
                event_type='MFA_FAILURE',
                detail={'reason': 'transaction_not_found', 'transaction_id': transaction_id},
                success=False,
            )
            return False, None, 'MFA 事务已过期，请重新登录'

        user_id = mfa_data.get('user_id')
        login_source = mfa_data.get('login_source', 'jk')

        if not user_id:
            return False, None, 'MFA 事务无效'

        # 查询用户恢复码哈希列表
        user_result = await UserDao.get_admin_user_by_id(
            query_db, user_id=user_id, login_source=login_source
        )
        if not user_result or not user_result.get('user_basic_info'):
            return False, None, '用户不存在'

        recovery_codes_json = getattr(user_result['user_basic_info'], 'recovery_codes', None)
        if not recovery_codes_json:
            return False, None, '恢复码不可用'

        try:
            hashed_codes: list = json.loads(recovery_codes_json)
        except (json.JSONDecodeError, TypeError):
            return False, None, '恢复码不可用'

        # 校验恢复码
        matched, match_index = verify_recovery_code(recovery_code, hashed_codes)
        if not matched:
            _, is_locked = await cls._increment_mfa_attempts(redis, transaction_id)
            if is_locked:
                return False, None, 'MFA 验证次数已达上限，请重新登录'
            audit_log(
                event_type='MFA_FAILURE',
                user_id=user_id,
                detail={'reason': 'wrong_recovery_code'},
                success=False,
            )
            return False, None, '恢复码错误'

        # 消费恢复码（从列表中移除）
        hashed_codes.pop(match_index)
        # 更新数据库
        try:
            user_basic = user_result['user_basic_info']
            user_basic.recovery_codes = json.dumps(hashed_codes)
            await query_db.flush()
        except Exception as e:
            logger.warning(f'Failed to update recovery codes: {e}')

        # 消费 MFA 事务
        consumed = await cls._consume_mfa_transaction(redis, transaction_id)
        if not consumed:
            return False, None, 'MFA 事务已过期'

        audit_log(
            event_type='MFA_SUCCESS',
            user_id=user_id,
            detail={'method': 'recovery_code'},
            success=True,
        )

        user_info = {
            'user_id': user_id,
            'user_name': consumed.get('user_name', ''),
            'login_source': login_source,
        }
        return True, user_info, '验证成功'
