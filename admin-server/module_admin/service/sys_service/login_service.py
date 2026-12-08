import jwt
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from fastapi import Depends, Form, Request
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from jwt.exceptions import InvalidTokenError
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Dict, List, Optional, Tuple, Union
from config.constant import CommonConstant, MenuConstant
from config.enums import RedisInitKeyConfig
from config.env import AppConfig, JwtConfig
from config.get_db import get_db
from config.security_config import MFA_TRANSACTION_TTL_SECONDS, SESSION_COOKIE_NAME
from exceptions.exception import (
    LoginException,
    AuthException,
    ServiceException,
    RateLimitException,
)
from module_admin.dao.sys_dao.login_dao import login_by_account
from module_admin.dao.sys_dao.user_dao import UserDao
from module_admin.entity.do.sys_do.menu_do import SysMenu
from module_admin.entity.vo.sys_vo.login_vo import (
    MenuTreeModel,
    MetaModel,
    RouterModel,
    UserLogin,
    UserRegister,
)
from module_admin.entity.vo.sys_vo.user_vo import (
    AddUserModel,
    CurrentUserModel,
    ResetUserModel,
    TokenData,
    UserInfoModel,
)
from module_admin.service.sys_service.user_service import UserService
from utils.common_util import SqlalchemyUtil
from utils.log_util import logger
from utils.pwd_util import PwdUtil
from utils.rate_limiter import RateLimiter, extract_client_ip
from utils.ticket_util import validate_and_consume_ticket
from utils.audit_util import audit_log

oauth2_scheme = OAuth2PasswordBearer(tokenUrl='login')
oauth2_scheme_optional = OAuth2PasswordBearer(tokenUrl='login', auto_error=False)


class CustomOAuth2PasswordRequestForm(OAuth2PasswordRequestForm):
    """
    自定义OAuth2PasswordRequestForm类，增加验证码、会话编号、RSA 密钥及 captcha_ticket 参数

    前端使用 multipart/form-data 或 application/x-www-form-urlencoded 提交。
    所有字段均为 Form 字段，OpenAPI 文档自动生成。
    """

    def __init__(
        self,
        grant_type: str = Form(default=None, regex='password'),
        username: str = Form(),
        password: Optional[str] = Form(default=""),
        scope: str = Form(default=''),
        client_id: Optional[str] = Form(default=None),
        client_secret: Optional[str] = Form(default=None),
        code: Optional[str] = Form(default=''),
        uuid: Optional[str] = Form(default=''),
        password_cipher: Optional[str] = Form(default=None, description='RSA-OAEP 加密后的密码密文'),
        kid: Optional[str] = Form(default=None, description='RSA 公钥指纹'),
        captcha_ticket: Optional[str] = Form(default='', description='一次性验证票据'),
        login_info: Optional[str] = Form(default=None, description='登录信息 JSON'),
    ):
        super().__init__(
            grant_type=grant_type,
            username=username,
            password=password,
            scope=scope,
            client_id=client_id,
            client_secret=client_secret,
        )
        self.code = code
        self.uuid = uuid
        self.password_cipher = password_cipher
        self.kid = kid
        self.captcha_ticket = captcha_ticket
        self.login_info = login_info


class LoginService:
    """
    登录模块服务层
    """

    @staticmethod
    def resolve_login_source(request: Request, login_user: Optional[UserLogin] = None) -> str:
        login_info = login_user.login_info if login_user and isinstance(login_user.login_info, dict) else {}
        source_candidates = [
            login_info.get('login_source'),
            login_info.get('center'),
            request.headers.get('X-Dash-Center'),
            request.headers.get('X-Login-Source'),
            request.query_params.get('login_source'),
        ]
        for candidate in source_candidates:
            normalized_candidate = str(candidate or '').strip().lower()
            if normalized_candidate in {'jk', 'jk-center'}:
                return 'jk'
            if normalized_candidate in {'sc', 'sc-center'}:
                return 'sc'

        # WHY: 现在前后端会通过不同业务中心子路径访问同一个 /dash-api；
        # 若前端尚未显式传 login_source，这里需要从 Referer/Origin 兜底识别，避免 sc 登录误查 jk 表。
        request_url_candidates = [
            request.headers.get('referer'),
            request.headers.get('origin'),
        ]
        for url in request_url_candidates:
            url_text = str(url or '').lower()
            if '/dash/sc-center' in url_text:
                return 'sc'
            if '/dash/jk-center' in url_text:
                return 'jk'
        return 'jk'

    @classmethod
    async def authenticate_user(
        cls, request: Request, query_db: AsyncSession, login_user: UserLogin
    ) -> Tuple[tuple, Optional[dict]]:
        """
        根据账号密码校验用户登录（增强安全版）

        新增安全特性：
        - 多维度限流（账号、IP+账号、IP 全局）
        - Captcha ticket 原子消费（验证码开启时）
        - MFA 检查（用户启用 MFA 时返回事务 ID）
        - 统一错误消息（防止账号枚举）
        - 审计日志

        :param request: Request对象
        :param query_db: orm对象
        :param login_user: 登录用户对象
        :return: (user_tuple, mfa_context) — mfa_context 为 None 表示无需 MFA
        :raises RateLimitException: 限流触发
        :raises LoginException: 登录失败（统一消息）
        """
        # ── 获取客户端真实 IP（可信代理感知） ──
        client_ip = extract_client_ip(
            x_forwarded_for=request.headers.get('X-Forwarded-For'),
            x_real_ip=request.headers.get('X-Real-IP'),
            client_host=request.client.host if request.client else None,
        )
        redis = request.app.state.redis

        # ── 获取登录账号 ──
        login_account = login_user.phonenumber
        if not login_account:
            raise LoginException(data='', message='账号、密码或验证信息错误')

        # ── 1. 多维度限流检查 ──
        block_result = await RateLimiter.check_all_blocks(redis, client_ip, login_account)
        if block_result:
            dimension, retry_after = block_result
            audit_log(
                event_type='RATE_LIMIT',
                user_name=login_account,
                ip=client_ip,
                detail={'dimension': dimension, 'retry_after': retry_after},
                success=False,
            )
            raise RateLimitException(
                message='账号、密码或验证信息错误',
                retry_after=retry_after,
            )

        # ── 检查 IP 黑名单 ──
        await cls.__check_login_ip(request)

        # ── 判断请求来源 ──
        request_from_swagger = (
            request.headers.get('referer').endswith('docs') if request.headers.get('referer') else False
        )
        request_from_redoc = (
            request.headers.get('referer').endswith('redoc') if request.headers.get('referer') else False
        )
        is_api_docs = (request_from_swagger or request_from_redoc) and AppConfig.app_env == 'dev'

        # ── 2. Captcha Ticket 验证 ──
        if login_user.captcha_enabled and not is_api_docs:
            captcha_ticket = login_user.captcha_ticket if hasattr(login_user, 'captcha_ticket') else None
            if not captcha_ticket:
                # 尝试从 login_info 中获取
                login_info = login_user.login_info if isinstance(login_user.login_info, dict) else {}
                captcha_ticket = login_info.get('captcha_ticket') if login_info else None
            if not captcha_ticket:
                audit_log(
                    event_type='LOGIN_FAILURE',
                    user_name=login_account,
                    ip=client_ip,
                    detail={'reason': 'missing_captcha_ticket'},
                    success=False,
                )
                await RateLimiter.increment_all_failures(redis, client_ip, login_account)
                raise LoginException(data='', message='账号、密码或验证信息错误')

            # 原子消费 ticket
            center = request.headers.get('X-Dash-Center', '')
            ticket_valid = await validate_and_consume_ticket(
                redis,
                str(captcha_ticket),
                expected_purpose='login',
                expected_center=str(center).strip().lower() if center else None,
            )
            if not ticket_valid:
                audit_log(
                    event_type='LOGIN_FAILURE',
                    user_name=login_account,
                    ip=client_ip,
                    detail={'reason': 'invalid_captcha_ticket'},
                    success=False,
                )
                await RateLimiter.increment_all_failures(redis, client_ip, login_account)
                raise LoginException(data='', message='账号、密码或验证信息错误')

        # ── 兼容旧版数学验证码校验 ──
        if login_user.captcha_enabled and not is_api_docs and not login_user.captcha_ticket:
            # 只有旧版前端还在用 code/uuid 验证码模式
            if login_user.code and login_user.uuid:
                await cls.__check_login_captcha(request, login_user)

        # ── 3. 查询用户 ──
        login_source = cls.resolve_login_source(request, login_user)
        try:
            user = await login_by_account(query_db, login_account, login_source)
        except Exception:
            user = None

        if not user:
            audit_log(
                event_type='LOGIN_FAILURE',
                user_name=login_account,
                ip=client_ip,
                detail={'reason': 'user_not_found'},
                success=False,
            )
            await RateLimiter.increment_all_failures(redis, client_ip, login_account)
            # 统一错误消息，防止账号枚举
            raise LoginException(data='', message='账号、密码或验证信息错误')

        # ── 4. 密码验证 ──
        if not PwdUtil.verify_password(login_user.password, user.password):
            audit_log(
                event_type='LOGIN_FAILURE',
                user_name=login_account,
                user_id=user.user_id,
                ip=client_ip,
                detail={'reason': 'wrong_password'},
                success=False,
            )
            await RateLimiter.increment_all_failures(redis, client_ip, login_account)
            raise LoginException(data='', message='账号、密码或验证信息错误')

        # ── 5. 账号状态检查 ──
        if user.status == '1':
            audit_log(
                event_type='LOGIN_FAILURE',
                user_name=login_account,
                user_id=user.user_id,
                ip=client_ip,
                detail={'reason': 'account_disabled'},
                success=False,
            )
            # 安全说明：此处密码已校验通过，仅持有正确密码者才能到达该分支，
            # 因此返回「账号已停用」不会造成账号枚举风险；同时避免运营误判为密码错误。
            raise LoginException(data='', message='该账号已被停用，请联系管理员')

        # ── 6. 登录成功：重置限流计数（不重置 IP 全局维度） ──
        await RateLimiter.reset_account_failures(redis, login_account)
        await RateLimiter.reset_ip_account_failures(redis, client_ip, login_account)

        # ── 7. MFA 检查 ──
        mfa_context = None
        mfa_enabled = getattr(user, 'mfa_enabled', None)
        if mfa_enabled:
            mfa_transaction_id = secrets.token_hex(32)
            mfa_data = {
                'user_id': user.user_id,
                'user_name': user.phonenumber,
                'login_source': login_source,
                'created_at': int(datetime.now(timezone.utc).timestamp()),
                'attempts': 0,
                'available_methods': ['totp'],  # 后续扩展 webauthn
            }
            mfa_key = f'{RedisInitKeyConfig.MFA_TRANSACTION.key}:{mfa_transaction_id}'
            await redis.set(
                mfa_key,
                __import__('json').dumps(mfa_data),
                ex=MFA_TRANSACTION_TTL_SECONDS,
            )
            mfa_context = {
                'mfa_transaction_id': mfa_transaction_id,
                'available_methods': ['totp'],
                'expires_in': MFA_TRANSACTION_TTL_SECONDS,
            }

        audit_log(
            event_type='LOGIN_SUCCESS',
            user_name=login_account,
            user_id=user.user_id,
            ip=client_ip,
            success=True,
        )

        return user, mfa_context

    @classmethod
    async def __check_login_ip(cls, request: Request):
        """
        校验用户登录ip是否在黑名单内

        :param request: Request对象
        :return: 校验结果
        """
        black_ip_value = await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.login.blackIPList')
        black_ip_list = black_ip_value.split(',') if black_ip_value else []
        request_ip = request.headers.get('X-Forwarded-For') or request.headers.get('X-Real-IP')
        if request_ip and ',' in request_ip:
            request_ip = request_ip.split(',')[0].strip()
        if request_ip and ':' in request_ip and '.' in request_ip:
            left, right = request_ip.rsplit(':', 1)
            if right.isdigit():
                request_ip = left
        if not request_ip and request.client:
            request_ip = request.client.host
        if request_ip in black_ip_list:
            logger.warning('当前IP禁止登录')
            raise LoginException(data='', message='当前IP禁止登录')
        return True

    @classmethod
    async def __check_login_captcha(cls, request: Request, login_user: UserLogin):
        """
        校验用户登录验证码

        :param request: Request对象
        :param login_user: 登录用户对象
        :return: 校验结果
        """
        captcha_value = await request.app.state.redis.get(f'{RedisInitKeyConfig.CAPTCHA_CODES.key}:{login_user.uuid}')
        if not captcha_value:
            logger.warning('验证码已失效')
            raise LoginException(data='', message='验证码已失效')
        if login_user.code != str(captcha_value):
            logger.warning('验证码错误')
            raise LoginException(data='', message='验证码错误')
        return True

    @classmethod
    async def create_access_token(cls, data: dict, expires_delta: Union[timedelta, None] = None):
        """
        根据登录信息创建当前用户token

        :param data: 登录信息
        :param expires_delta: token有效期
        :return: token
        """
        to_encode = data.copy()
        if expires_delta:
            expire = datetime.now(timezone.utc) + expires_delta
        else:
            expire = datetime.now(timezone.utc) + timedelta(minutes=30)
        to_encode.update({'exp': expire})
        encoded_jwt = jwt.encode(to_encode, JwtConfig.jwt_secret_key, algorithm=JwtConfig.jwt_algorithm)
        return encoded_jwt

    @classmethod
    async def get_current_user(
        cls, request: Request, token: Optional[str] = Depends(oauth2_scheme_optional), query_db: AsyncSession = Depends(get_db)
    ):
        """
        根据 Session Cookie 或 JWT Bearer Token 获取当前用户信息。

        优先级：
        1. __Host-dash_session Cookie（HttpOnly，推荐方案）
        2. Authorization: Bearer <jwt>（兼容方案）

        :param request: Request对象
        :param token: 可选的 Bearer token（auto_error=False，无 Header 时为 None）
        :param query_db: orm对象
        :return: 当前用户信息对象
        :raise: 令牌异常AuthException
        """
        # ── 方案 1：HttpOnly Session Cookie 鉴权（优先）──
        session_cookie = request.cookies.get(SESSION_COOKIE_NAME)
        if session_cookie:
            from utils.session_util import get_session
            session_data = await get_session(request.app.state.redis, session_cookie)
            if session_data:
                user_id = session_data.get('user_id')
                login_source = session_data.get('login_source', 'jk')
                if not user_id:
                    logger.warning('Session 数据缺少 user_id')
                    raise AuthException(data='', message='用户会话无效')

                # 从 DB 加载完整用户信息（保证数据新鲜，不走 Redis 缓存）
                query_user = await UserDao.get_admin_user_by_id(
                    query_db, user_id=int(user_id), login_source=login_source
                )
            else:
                logger.warning(f'Session 不存在或已过期: sid={session_cookie[:16]}...')
                raise AuthException(data='', message='用户会话已过期，请重新登录')
        elif token:
            # ── 方案 2：JWT Bearer Token 鉴权（兼容）──
            try:
                if token.startswith('Bearer'):
                    token = token.split(' ')[1]
                payload = jwt.decode(token, JwtConfig.jwt_secret_key, algorithms=[JwtConfig.jwt_algorithm])
                user_id: str = payload.get('user_id')
                session_id: str = payload.get('session_id')
                login_source: str = payload.get('login_source') or 'jk'
                if not user_id:
                    logger.warning('用户token不合法')
                    raise AuthException(data='', message='用户token不合法')
                token_data = TokenData(user_id=int(user_id))
            except InvalidTokenError:
                logger.warning('用户token已失效，请重新登录')
                raise AuthException(data='', message='用户token已失效，请重新登录')

            query_user = await UserDao.get_admin_user_by_id(
                query_db, user_id=token_data.user_id, login_source=login_source
            )
            if query_user.get('user_basic_info') is None:
                logger.warning('用户token不合法')
                raise AuthException(data='', message='用户token不合法')
            if AppConfig.app_same_time_login:
                redis_token = await request.app.state.redis.get(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}')
            else:
                # 此方法可实现同一账号同一时间只能登录一次
                redis_token = await request.app.state.redis.get(
                    f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{query_user.get("user_basic_info").user_id}'
                )
            if token != redis_token:
                logger.warning('用户token已失效，请重新登录')
                raise AuthException(data='', message='用户token已失效，请重新登录')

            # JWT 方式登录成功，刷新 Redis 中的 token 和心跳
            if AppConfig.app_same_time_login:
                await request.app.state.redis.set(
                    f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}',
                    redis_token,
                    ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
                )
            else:
                await request.app.state.redis.set(
                    f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{query_user.get("user_basic_info").user_id}',
                    redis_token,
                    ex=timedelta(minutes=JwtConfig.jwt_redis_expire_minutes),
                )

            await cls.refresh_online_heartbeat(request, session_id)
        else:
            # 既无 Session Cookie 也无 Bearer Token
            logger.warning('请求缺少认证信息（无 Cookie 且无 Authorization Header）')
            raise AuthException(data='', message='用户未登录或会话已过期')

        # ── 公共：从查询结果构造 CurrentUserModel ──
        if query_user.get('user_basic_info') is None:
            logger.warning('用户不存在')
            raise AuthException(data='', message='用户不存在')

        role_id_list = [item.role_id for item in query_user.get('user_role_info')]
        if 1 in role_id_list:
            permissions = ['*:*:*']
        else:
            permissions = [row.perms for row in query_user.get('user_menu_info') if row.perms]
        post_ids = ','.join([str(row.post_id) for row in query_user.get('user_post_info')])
        role_ids = ','.join([str(row.role_id) for row in query_user.get('user_role_info')])
        roles = [row.role_key for row in query_user.get('user_role_info')]

        dept_info = SqlalchemyUtil.serialize_result(query_user.get('user_dept_info'))
        if dept_info:
            dept_info['dept_name'] = dept_info.get('dept_full_name') or dept_info['dept_name']

        user_basic = SqlalchemyUtil.serialize_result(query_user.get('user_basic_info'))
        user_basic.pop('password', None)

        current_user = CurrentUserModel(
            permissions=permissions,
            roles=roles,
            user=UserInfoModel(
                **user_basic,
                post_ids=post_ids,
                role_ids=role_ids,
                dept=dept_info,
                role=SqlalchemyUtil.serialize_result(query_user.get('user_role_info')),
                admin=1 in role_id_list,
            ),
        )
        return current_user

    @classmethod
    async def get_current_user_routers(cls, user_id: int, query_db: AsyncSession, login_source: str = 'jk'):
        """
        根据用户id获取当前用户路由信息

        :param user_id: 用户id
        :param query_db: orm对象
        :return: 当前用户路由信息对象
        """
        query_user = await UserDao.get_admin_user_by_id(
            query_db, user_id=user_id, login_source=login_source
        )
        user_router_menu = sorted(
            [
                row
                for row in query_user.get('user_menu_info')
                if row.menu_type in [MenuConstant.TYPE_DIR, MenuConstant.TYPE_MENU]
            ],
            key=lambda x: x.order_num,
        )
        menus = cls.__generate_menus(0, user_router_menu)
        user_router = cls.__generate_user_router_menu(menus)
        return [router.model_dump(exclude_unset=True) for router in user_router]

    @classmethod
    def __generate_menus(cls, pid: int, permission_list: List[SysMenu]):
        """
        工具方法：根据菜单信息生成菜单信息树形嵌套数据

        :param pid: 菜单id
        :param permission_list: 菜单列表信息
        :return: 菜单信息树形嵌套数据
        """
        menu_list: List[MenuTreeModel] = []
        for permission in permission_list:
            if permission.parent_id == pid:
                children = cls.__generate_menus(permission.menu_id, permission_list)
                menu_list_data = MenuTreeModel(**SqlalchemyUtil.serialize_result(permission))
                if children:
                    menu_list_data.children = children
                menu_list.append(menu_list_data)

        return menu_list

    @classmethod
    def __generate_user_router_menu(cls, permission_list: List[MenuTreeModel]):
        """
        工具方法：根据菜单树信息生成路由信息树形嵌套数据

        :param permission_list: 菜单树列表信息
        :return: 路由信息树形嵌套数据
        """
        router_list: List[RouterModel] = []
        for permission in permission_list:
            router = RouterModel(
                hidden=True if permission.visible == '1' else False,
                name=RouterUtil.get_router_name(permission),
                path=RouterUtil.get_router_path(permission),
                component=RouterUtil.get_component(permission),
                query=permission.query,
                meta=MetaModel(
                    title=permission.menu_name,
                    icon=permission.icon,
                    no_cache=True if permission.is_cache == 1 else False,
                    link=permission.path if RouterUtil.is_http(permission.path) else None,
                ),
            )
            c_menus = permission.children
            if c_menus and permission.menu_type == MenuConstant.TYPE_DIR:
                router.always_show = True
                router.redirect = 'noRedirect'
                router.children = cls.__generate_user_router_menu(c_menus)
            elif RouterUtil.is_menu_frame(permission):
                router.meta = None
                children_list: List[RouterModel] = []
                children = RouterModel(
                    path=permission.path,
                    component=permission.component,
                    name=RouterUtil.get_route_name(permission.route_name, permission.path),
                    meta=MetaModel(
                        title=permission.menu_name,
                        icon=permission.icon,
                        no_cache=True if permission.is_cache == 1 else False,
                        link=permission.path if RouterUtil.is_http(permission.path) else None,
                    ),
                    query=permission.query,
                )
                children_list.append(children)
                router.children = children_list
            elif permission.parent_id == 0 and RouterUtil.is_inner_link(permission):
                router.meta = MetaModel(title=permission.menu_name, icon=permission.icon)
                router.path = '/'
                children_list: List[RouterModel] = []
                router_path = RouterUtil.inner_link_replace_each(permission.path)
                children = RouterModel(
                    path=router_path,
                    component=MenuConstant.INNER_LINK,
                    name=RouterUtil.get_route_name(permission.route_name, permission.path),
                    meta=MetaModel(
                        title=permission.menu_name,
                        icon=permission.icon,
                        link=permission.path if RouterUtil.is_http(permission.path) else None,
                    ),
                )
                children_list.append(children)
                router.children = children_list

            router_list.append(router)

        return router_list

    @classmethod
    async def register_user_services(cls, request: Request, query_db: AsyncSession, user_register: UserRegister):
        """
        用户注册services

        :param request: Request对象
        :param query_db: orm对象
        :param user_register: 注册用户对象
        :return: 注册结果
        """
        register_enabled = (
            True
            if await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.account.registerUser')
            == 'true'
            else False
        )
        captcha_enabled = (
            True
            if await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.account.captchaEnabled')
            == 'true'
            else False
        )
        if user_register.password == user_register.confirm_password:
            if register_enabled:
                if captcha_enabled:
                    captcha_value = await request.app.state.redis.get(
                        f'{RedisInitKeyConfig.CAPTCHA_CODES.key}:{user_register.uuid}'
                    )
                    if not captcha_value:
                        raise ServiceException(message='验证码已失效')
                    elif user_register.code != str(captcha_value):
                        raise ServiceException(message='验证码错误')
                add_user = AddUserModel(
                    phonenumber=user_register.phonenumber,
                    nick_name=user_register.phonenumber,
                    password=PwdUtil.get_password_hash(user_register.password),
                )
                result = await UserService.add_user_services(query_db, add_user)
                return result
            else:
                raise ServiceException(message='注册程序已关闭，禁止注册')
        else:
            raise ServiceException(message='两次输入的密码不一致')

    @classmethod
    async def logout_services(cls, request: Request, session_id: str, user_id: Optional[Union[int, str]] = None):
        """
        退出登录services

        :param request: Request对象
        :param session_id: 会话编号
        :return: 退出登录结果
        """
        await request.app.state.redis.delete(f'{RedisInitKeyConfig.ONLINE_HEARTBEAT.key}:{session_id}')
        if AppConfig.app_same_time_login:
            await request.app.state.redis.delete(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}')
        else:
            if user_id is None:
                payload = None
                try:
                    redis_token = await request.app.state.redis.get(
                        f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}'
                    )
                    if redis_token:
                        payload = jwt.decode(
                            redis_token,
                            JwtConfig.jwt_secret_key,
                            algorithms=[JwtConfig.jwt_algorithm],
                            options={'verify_exp': False},
                        )
                except Exception:
                    payload = None
                user_id = payload.get('user_id') if payload else None
            if user_id is not None and str(user_id).strip() != '':
                await request.app.state.redis.delete(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{user_id}')
            await request.app.state.redis.delete(f'{RedisInitKeyConfig.ACCESS_TOKEN.key}:{session_id}')
        # await request.app.state.redis.delete(f'{current_user.user.user_id}_access_token')
        # await request.app.state.redis.delete(f'{current_user.user.user_id}_session_id')

        return True

    @classmethod
    async def refresh_online_heartbeat(cls, request: Request, session_id: str):
        if not session_id:
            return
        await request.app.state.redis.set(
            f'{RedisInitKeyConfig.ONLINE_HEARTBEAT.key}:{session_id}',
            '1',
            ex=timedelta(seconds=AppConfig.app_online_heartbeat_seconds),
        )


class RouterUtil:
    """
    路由处理工具类
    """

    @classmethod
    def get_router_name(cls, menu: MenuTreeModel):
        """
        获取路由名称

        :param menu: 菜单数对象
        :return: 路由名称
        """
        # 非外链并且是一级目录（类型为目录）
        if cls.is_menu_frame(menu):
            return ''

        return cls.get_route_name(menu.route_name, menu.path)

    @classmethod
    def get_route_name(cls, name: str, path: str):
        """
        获取路由名称，如没有配置路由名称则取路由地址

        :param name: 路由名称
        :param path: 路由地址
        :return: 路由名称（驼峰格式）
        """
        router_name = name if name else path
        return router_name.capitalize()

    @classmethod
    def get_router_path(cls, menu: MenuTreeModel):
        """
        获取路由地址

        :param menu: 菜单数对象
        :return: 路由地址
        """
        # 内链打开外网方式
        router_path = menu.path
        if menu.parent_id != 0 and cls.is_inner_link(menu):
            router_path = cls.inner_link_replace_each(router_path)
        # 非外链并且是一级目录（类型为目录）
        if menu.parent_id == 0 and menu.menu_type == MenuConstant.TYPE_DIR and menu.is_frame == MenuConstant.NO_FRAME:
            router_path = f'/{menu.path}'
        # 非外链并且是一级目录（类型为菜单）
        elif cls.is_menu_frame(menu):
            router_path = '/'
        return router_path

    @classmethod
    def get_component(cls, menu: MenuTreeModel):
        """
        获取组件信息

        :param menu: 菜单数对象
        :return: 组件信息
        """
        component = MenuConstant.LAYOUT
        if menu.component and not cls.is_menu_frame(menu):
            component = menu.component
        elif (menu.component is None or menu.component == '') and menu.parent_id != 0 and cls.is_inner_link(menu):
            component = MenuConstant.INNER_LINK
        elif (menu.component is None or menu.component == '') and cls.is_parent_view(menu):
            component = MenuConstant.PARENT_VIEW
        return component

    @classmethod
    def is_menu_frame(cls, menu: MenuTreeModel):
        """
        判断是否为菜单内部跳转

        :param menu: 菜单数对象
        :return: 是否为菜单内部跳转
        """
        return (
            menu.parent_id == 0 and menu.menu_type == MenuConstant.TYPE_MENU and menu.is_frame == MenuConstant.NO_FRAME
        )

    @classmethod
    def is_inner_link(cls, menu: MenuTreeModel):
        """
        判断是否为内链组件

        :param menu: 菜单数对象
        :return: 是否为内链组件
        """
        return menu.is_frame == MenuConstant.NO_FRAME and cls.is_http(menu.path)

    @classmethod
    def is_parent_view(cls, menu: MenuTreeModel):
        """
        判断是否为parent_view组件

        :param menu: 菜单数对象
        :return: 是否为parent_view组件
        """
        return menu.parent_id != 0 and menu.menu_type == MenuConstant.TYPE_DIR

    @classmethod
    def is_http(cls, link: str):
        """
        判断是否为http(s)://开头

        :param link: 链接
        :return: 是否为http(s)://开头
        """
        return link.startswith(CommonConstant.HTTP) or link.startswith(CommonConstant.HTTPS)

    @classmethod
    def inner_link_replace_each(cls, path: str):
        """
        内链域名特殊字符替换

        :param path: 内链域名
        :return: 替换后的内链域名
        """
        old_values = [CommonConstant.HTTP, CommonConstant.HTTPS, CommonConstant.WWW, '.', ':']
        new_values = ['', '', '', '/', '/']
        for old, new in zip(old_values, new_values):
            path = path.replace(old, new)
        return path
