import json
import jwt
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from zoneinfo import ZoneInfo
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional
from config.constant import HttpStatusConstant
from config.enums import BusinessType, RedisInitKeyConfig
from config.env import AppConfig, JwtConfig
from config.get_db import get_db
from config.security_config import SESSION_COOKIE_NAME
from module_admin.annotation.log_annotation import Log
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sys_vo.login_vo import UserLogin, UserRegister, Token
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel, EditUserModel, ResetUserModel
from module_admin.entity.vo.sys_vo.mfa_vo import MfaRequiredResponse
from module_admin.service.sys_service.login_service import CustomOAuth2PasswordRequestForm, LoginService, oauth2_scheme, oauth2_scheme_optional
from module_admin.service.sys_service.user_service import UserService
from utils.log_util import logger
from utils.response_util import ResponseUtil, jsonable_encoder
from utils.rsa_util import get_public_key_info, rsa_decrypt_password
from utils.rate_limiter import RateLimiter, extract_client_ip
from utils.session_util import create_session, generate_session_id, get_session, set_session_cookie, delete_session_cookie
from utils.audit_util import audit_log


loginController = APIRouter()


@loginController.get('/publicKey')
async def get_public_key():
    """获取 RSA 公钥（用于前端加密密码）

    返回 RSA-OAEP-256 公钥信息，前端使用 Web Crypto API 加密密码。
    私钥仅存服务端，永不传输。
    """
    rsa_info = get_public_key_info()
    return ResponseUtil.success(
        dict_content={
            # RSA 非对称加密，私钥永不出服务器
            'kid': rsa_info['kid'],
            'public_key': rsa_info['public_key'],
            'alg': rsa_info['alg'],
            'expires_at': rsa_info['expires_at'],
        }
    )


@loginController.post('/login', response_model=Token)
@Log(title='用户登录', business_type=BusinessType.OTHER, log_type='login')
async def login(
    request: Request, form_data: CustomOAuth2PasswordRequestForm = Depends(), query_db: AsyncSession = Depends(get_db)
):
    """增强安全登录流程

    1. RSA 密码解密
    2. 多维度限流（账号/IP/IP+账号）
    3. Captcha ticket 消费
    4. 密码验证
    5. MFA 检查（返回 202 如需 MFA）
    6. 签发 JWT + Cookie 会话

    安全保证：RSA-OAEP 加密、一次性 captcha_ticket、服务端限流、MFA、HttpOnly Session。
    公开认证接口不再要求 X-Nonce/X-Timestamp/X-Signature 旧 HMAC 签名头。
    """
    captcha_enabled = (
        True
        if await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.account.captchaEnabled')
        == 'true'
        else False
    )

    raw_password = form_data.password

    # ── RSA 非对称解密（password_cipher + kid，均为 Form 字段） ──
    password_cipher = form_data.password_cipher
    if password_cipher:
        kid = form_data.kid
        try:
            raw_password = rsa_decrypt_password(str(password_cipher), str(kid) if kid else None)
            logger.info('Password decrypted via RSA-OAEP')
        except Exception as e:
            logger.warning(f'RSA password decryption failed: {e}')
            return ResponseUtil.failure(msg='账号、密码或验证信息错误')

    user = UserLogin(
        phonenumber=form_data.username,
        password=raw_password,
        code=form_data.code,
        uuid=form_data.uuid,
        captcha_ticket=str(form_data.captcha_ticket) if form_data.captcha_ticket else '',
        login_info=form_data.login_info,
        captcha_enabled=captcha_enabled,
    )

    # ── 调用增强认证（内部处理限流和 ticket 消费）──
    login_user, mfa_context = await LoginService.authenticate_user(request, query_db, user)

    # ── MFA 检查：密码正确但需要 MFA 时返回 202 ──
    if mfa_context is not None:
        logger.info(f'MFA required for user: {login_user.phonenumber}')
        return JSONResponse(
            content=jsonable_encoder({
                'code': HttpStatusConstant.ACCEPTED,
                'msg': '需要进行多因素认证',
                'mfa_required': True,
                'mfa_transaction_id': mfa_context['mfa_transaction_id'],
                'available_methods': mfa_context['available_methods'],
                'expires_in': mfa_context['expires_in'],
            }),
            status_code=202,
        )

    # ── 登录成功：签发 JWT ──
    login_source = LoginService.resolve_login_source(request, user)
    access_token_expires = timedelta(minutes=JwtConfig.jwt_expire_minutes)
    session_id = generate_session_id()
    # dept_name 暂未从 admin 用户预加载，后续如需可增加显式查询
    dept_name = None

    access_token = await LoginService.create_access_token(
        data={
            'user_id': str(login_user.user_id),
            'phonenumber': login_user.phonenumber,
            'dept_name': dept_name,
            'session_id': session_id,
            'login_info': user.login_info,
            'login_source': login_source,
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
            f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{login_user.user_id}',
            access_token,
            ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
        )

    await LoginService.refresh_online_heartbeat(request, session_id)

    # ── 存储服务端会话到 Redis（HttpOnly Cookie 鉴权核心）──
    # 仅存储认证必需字段；get_current_user 会从 DB 加载完整用户信息
    enc_key = await create_session(
        redis=request.app.state.redis,
        session_id=session_id,
        user_id=login_user.user_id,
        user_name=login_user.phonenumber,
        tenant_id=None,
        dept_id=getattr(login_user, 'dept_id', None),
        roles=[],
        permissions=[],
        login_source=login_source,
    )

    # 在 commit 前记录日志，避免 commit 后实体过期触发隐式查询
    logger.info(f'登录成功: user={login_user.phonenumber}')

    try:
        await UserService.edit_user_services(
            query_db,
            EditUserModel(
                user_id=login_user.user_id,
                login_date=datetime.now(tz=ZoneInfo(AppConfig.app_timezone)).replace(tzinfo=None),
                type='status',
            ),
        )
    except Exception:
        pass

    request_from_swagger = request.headers.get('referer').endswith('docs') if request.headers.get('referer') else False
    request_from_redoc = request.headers.get('referer').endswith('redoc') if request.headers.get('referer') else False
    if request_from_swagger or request_from_redoc:
        return {'access_token': access_token, 'token_type': 'Bearer'}

    # ── 浏览器 Session 登录：只设 Cookie，会话加密密钥随响应下发（前端仅存内存）──
    response = ResponseUtil.success(msg='登录成功', data={'enc_key': enc_key})
    set_session_cookie(response, session_id)
    response.headers['Cache-Control'] = 'no-store, private'
    response.headers['Pragma'] = 'no-cache'
    return response


@loginController.get('/getInfo', response_model=CurrentUserModel)
async def get_login_user_info(
    request: Request, current_user: CurrentUserModel = Depends(LoginService.get_current_user)
):
    logger.info('获取成功')
    current_dict = current_user.model_dump()
    user_dict = current_dict.get('user')
    if isinstance(user_dict, dict):
        non_core_fields = [
            'password',
            'login_ip', 'login_date',
            'create_by', 'create_time', 'update_by', 'update_time',
            'del_flag', 'user_type', 'sex', 'remark',
        ]
        for key in non_core_fields:
            user_dict.pop(key, None)
        dept = user_dict.get('dept')
        if isinstance(dept, dict):
            for key in non_core_fields:
                dept.pop(key, None)

    # 会话级加密密钥随响应下发：页面刷新后前端内存密钥的唯一恢复点
    session_cookie = request.cookies.get(SESSION_COOKIE_NAME)
    if session_cookie:
        session_data = await get_session(request.app.state.redis, session_cookie)
        if session_data and session_data.get('enc_key'):
            current_dict['enc_key'] = session_data['enc_key']

    return ResponseUtil.success(dict_content=current_dict)


@loginController.get('/ping')
async def ping(request: Request, current_user: CurrentUserModel = Depends(LoginService.get_current_user)):
    return ResponseUtil.success(msg='pong')


@loginController.get('/getRouters')
async def get_login_user_routers(
    request: Request,
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    query_db: AsyncSession = Depends(get_db),
):
    login_source = LoginService.resolve_login_source(request)
    logger.info('获取成功')
    user_routers = await LoginService.get_current_user_routers(
        current_user.user.user_id, query_db, login_source
    )

    return ResponseUtil.success(data=user_routers)


@loginController.post('/register', response_model=CrudResponseModel)
async def register_user(request: Request, user_register: UserRegister, query_db: AsyncSession = Depends(get_db)):
    user_register_result = await LoginService.register_user_services(request, query_db, user_register)
    logger.info(user_register_result.message)

    return ResponseUtil.success(data=user_register_result, msg=user_register_result.message)


@loginController.post('/logout')
async def logout(request: Request, token: Optional[str] = Depends(oauth2_scheme_optional)):
    """
    退出登录 — 支持 Cookie Session 鉴权（推荐）和 JWT Bearer 鉴权（兼容）。

    1. 优先从 __Host-dash_session Cookie 获取 session_id
    2. 若无 Cookie，回退到 JWT Bearer Token
    3. 清理 Redis 会话和 access_token
    4. 清除 HttpOnly Cookie
    5. CSRF 防护由 CsrfMiddleware 统一处理（Origin/Referer 校验）
    """
    from utils.session_util import delete_session, delete_session_cookie, get_session

    session_id: Optional[str] = None
    user_id: Optional[int] = None

    # ── 方案 1：Cookie Session 鉴权（推荐）──
    session_cookie = request.cookies.get(SESSION_COOKIE_NAME)
    if session_cookie:
        session_data = await get_session(request.app.state.redis, session_cookie)
        if session_data:
            session_id = session_cookie
            user_id = session_data.get('user_id')
            # 清理 Redis access_token（按 session_id 索引）
            try:
                await request.app.state.redis.delete(
                    f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}'
                )
            except Exception:
                pass
            try:
                await request.app.state.redis.delete(
                    f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{user_id}'
                )
            except Exception:
                pass
            # 清理 online heartbeat
            try:
                await request.app.state.redis.delete(
                    f'{RedisInitKeyConfig.ONLINE_HEARTBEAT.key}:{session_id}'
                )
            except Exception:
                pass
            logger.info(f'Cookie 退出: user_id={user_id}, sid={session_id[:16]}...')
        else:
            logger.warning(f'Cookie 退出失败：Session 不存在或已过期: sid={session_cookie[:16]}...')
    elif token:
        # ── 方案 2：JWT Bearer Token 鉴权（兼容）──
        try:
            if token.startswith('Bearer'):
                token = token.split(' ')[1]
            payload = jwt.decode(
                token, JwtConfig.jwt_secret_key, algorithms=[JwtConfig.jwt_algorithm],
                options={'verify_exp': False}
            )
            session_id = payload.get('session_id')
            user_id_str = payload.get('user_id')
            if user_id_str:
                user_id = int(user_id_str) if str(user_id_str).isdigit() else None
            await LoginService.logout_services(request, session_id, user_id_str)
            logger.info(f'JWT 退出: user_id={user_id}, sid={str(session_id)[:16] if session_id else "N/A"}...')
        except Exception as e:
            logger.warning(f'JWT 退出解析失败: {e}')

    # ── 清理 Redis Session ──
    if session_id:
        try:
            await delete_session(request.app.state.redis, session_id)
        except Exception as e:
            logger.warning(f'删除 Redis Session 失败: {e}')

    # ── 审计日志 ──
    audit_log(
        event_type='LOGOUT',
        user_id=user_id,
        detail={'session_id': session_id},
        success=True,
    )

    response = ResponseUtil.success(msg='退出成功')
    delete_session_cookie(response)
    return response
