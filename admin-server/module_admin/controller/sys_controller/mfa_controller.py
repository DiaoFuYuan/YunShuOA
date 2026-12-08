"""
MFA 控制器

POST /api/sys/mfa/totp/verify     — TOTP 动态码校验
POST /api/sys/mfa/recovery/verify — 恢复码校验
POST /api/sys/mfa/webauthn/options — WebAuthn 认证参数（预留）
POST /api/sys/mfa/webauthn/verify  — WebAuthn 签名校验（预留）
"""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import RedisInitKeyConfig
from config.env import AppConfig, JwtConfig
from config.get_db import get_db
from module_admin.entity.vo.sys_vo.mfa_vo import (
    TotpVerifyRequest,
    RecoveryVerifyRequest,
    WebAuthnOptionsRequest,
    WebAuthnVerifyRequest,
)
from module_admin.entity.vo.sys_vo.user_vo import EditUserModel
from module_admin.service.sys_service.login_service import LoginService
from module_admin.service.sys_service.mfa_service import MfaService
from module_admin.service.sys_service.user_service import UserService
from utils.log_util import logger
from utils.response_util import ResponseUtil
from utils.session_util import create_session, generate_session_id, set_session_cookie


mfaController = APIRouter()


@mfaController.post('/mfa/totp/verify')
async def verify_totp(
    request: Request,
    verify_req: TotpVerifyRequest,
    query_db: AsyncSession = Depends(get_db),
):
    """
    校验 TOTP 动态码。

    MFA 事务通过后签发正式 JWT token。
    """
    success, user_info, msg = await MfaService.verify_totp_code(
        redis=request.app.state.redis,
        query_db=query_db,
        transaction_id=verify_req.mfa_transaction_id,
        code=verify_req.code,
    )

    if not success:
        return ResponseUtil.failure(msg=msg)

    # ── 签发正式 JWT ──
    access_token_expires = timedelta(minutes=JwtConfig.jwt_expire_minutes)
    session_id = generate_session_id()

    access_token = await LoginService.create_access_token(
        data={
            'user_id': str(user_info['user_id']),
            'user_name': user_info['user_name'],
            'session_id': session_id,
            'login_source': user_info['login_source'],
        },
        expires_delta=access_token_expires,
    )

    if AppConfig.app_same_time_login:
        await request.app.state.redis.set(
            f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}',
            access_token,
            ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
        )
    else:
        await request.app.state.redis.set(
            f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{user_info["user_id"]}',
            access_token,
            ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
        )

    await LoginService.refresh_online_heartbeat(request, session_id)

    # ── 存储服务端会话到 Redis（HttpOnly Cookie 鉴权核心）──
    enc_key = await create_session(
        redis=request.app.state.redis,
        session_id=session_id,
        user_id=user_info['user_id'],
        user_name=user_info['user_name'],
        tenant_id=None,
        dept_id=None,
        roles=[],
        permissions=[],
        login_source=user_info['login_source'],
    )

    try:
        await UserService.edit_user_services(
            query_db,
            EditUserModel(
                user_id=user_info['user_id'],
                login_date=datetime.now(tz=ZoneInfo(AppConfig.app_timezone)).replace(tzinfo=None),
                type='status',
            ),
        )
    except Exception:
        pass

    logger.info(f'MFA 验证成功: user={user_info["user_name"]}')
    response = ResponseUtil.success(msg='认证成功', data={'enc_key': enc_key})
    set_session_cookie(response, session_id)
    response.headers['Cache-Control'] = 'no-store, private'
    response.headers['Pragma'] = 'no-cache'
    return response


@mfaController.post('/mfa/recovery/verify')
async def verify_recovery(
    request: Request,
    verify_req: RecoveryVerifyRequest,
    query_db: AsyncSession = Depends(get_db),
):
    """
    校验一次性恢复码。

    恢复码使用后从数据库移除，不可重用。
    """
    success, user_info, msg = await MfaService.verify_recovery_code_service(
        redis=request.app.state.redis,
        query_db=query_db,
        transaction_id=verify_req.mfa_transaction_id,
        recovery_code=verify_req.recovery_code,
    )

    if not success:
        return ResponseUtil.failure(msg=msg)

    # ── 签发正式 JWT ──
    access_token_expires = timedelta(minutes=JwtConfig.jwt_expire_minutes)
    session_id = generate_session_id()

    access_token = await LoginService.create_access_token(
        data={
            'user_id': str(user_info['user_id']),
            'user_name': user_info['user_name'],
            'session_id': session_id,
            'login_source': user_info['login_source'],
        },
        expires_delta=access_token_expires,
    )

    if AppConfig.app_same_time_login:
        await request.app.state.redis.set(
            f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}',
            access_token,
            ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
        )
    else:
        await request.app.state.redis.set(
            f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{user_info["user_id"]}',
            access_token,
            ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
        )

    await LoginService.refresh_online_heartbeat(request, session_id)

    # ── 存储服务端会话到 Redis（HttpOnly Cookie 鉴权核心）──
    enc_key = await create_session(
        redis=request.app.state.redis,
        session_id=session_id,
        user_id=user_info['user_id'],
        user_name=user_info['user_name'],
        tenant_id=None,
        dept_id=None,
        roles=[],
        permissions=[],
        login_source=user_info['login_source'],
    )

    try:
        await UserService.edit_user_services(
            query_db,
            EditUserModel(
                user_id=user_info['user_id'],
                login_date=datetime.now(tz=ZoneInfo(AppConfig.app_timezone)).replace(tzinfo=None),
                type='status',
            ),
        )
    except Exception:
        pass

    logger.info(f'MFA 恢复码验证成功: user={user_info["user_name"]}')
    response = ResponseUtil.success(msg='认证成功', data={'enc_key': enc_key})
    set_session_cookie(response, session_id)
    response.headers['Cache-Control'] = 'no-store, private'
    response.headers['Pragma'] = 'no-cache'
    return response


@mfaController.post('/mfa/webauthn/options')
async def webauthn_options(request: Request, options_req: WebAuthnOptionsRequest):
    """
    WebAuthn 认证参数生成（预留接口）。

    当前返回 TOTP 兼容提示。完整 WebAuthn 实现需要：
    - fido2 或 webauthn 库
    - 用户注册通行密钥
    - challenge-response 协议
    """
    return ResponseUtil.success(
        msg='WebAuthn 暂未完全支持，请使用 TOTP 或恢复码',
        dict_content={'available': False},
    )


@mfaController.post('/mfa/webauthn/verify')
async def webauthn_verify(request: Request, verify_req: WebAuthnVerifyRequest):
    """
    WebAuthn 签名校验（预留接口）。
    """
    return ResponseUtil.failure(msg='WebAuthn 暂未完全支持，请使用 TOTP 或恢复码')
