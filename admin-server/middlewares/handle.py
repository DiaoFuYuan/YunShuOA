from fastapi import FastAPI
from middlewares.cors_middleware import add_cors_middleware
from middlewares.encryption_middleware import EncryptionMiddleware
from middlewares.csrf_middleware import CsrfMiddleware
from middlewares.gzip_middleware import add_gzip_middleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from utils.log_util import logger


class SecurityHeaderMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        if 'server' in response.headers:
            del response.headers['server']

        # 全局 API 防缓存：对所有 JSON 响应添加 Cache-Control 头
        # 防御纵深：即使某个端点忘记设置，中间件层也会兜底
        content_type = response.headers.get('Content-Type') or ''
        if 'application/json' in content_type:
            if 'Cache-Control' not in response.headers:
                response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate, private'

        set_cookie = response.headers.get('Set-Cookie')
        if set_cookie and 'sl-session' in set_cookie:
            cookie_parts = [part.strip() for part in set_cookie.split(';')]
            new_parts = [cookie_parts[0]]
            has_secure = False
            has_samesite = False
            has_httponly = False
            for part in cookie_parts[1:]:
                lower = part.lower()
                if lower == 'secure':
                    has_secure = True
                if lower.startswith('samesite'):
                    has_samesite = True
                if lower == 'httponly':
                    has_httponly = True
                if lower != 'secure' and not lower.startswith('samesite'):
                    new_parts.append(part)
            if not has_secure:
                new_parts.append('Secure')
            if not has_samesite:
                new_parts.append('SameSite=Strict')
            if not has_httponly:
                new_parts.append('HttpOnly')
            response.headers['Set-Cookie'] = '; '.join(new_parts)

        return response


class AuthConflictMiddleware(BaseHTTPMiddleware):
    """
    JWT + Cookie 会话冲突解决中间件

    规则：
    1. 同一请求同时携带 Cookie 和 Bearer Token 时，Cookie 优先。
    2. 如果 Cookie 用户和 JWT 用户不同，返回 401 拒绝（不任选一个）。
    3. 审计日志记录 auth_method。

    JWT 标记为迁移方案。
    """

    async def dispatch(self, request: Request, call_next):
        has_cookie = '__Host-dash_session' in request.cookies
        has_bearer = bool(request.headers.get('Authorization', '').startswith('Bearer '))

        if has_cookie and has_bearer:
            # 两者同时存在 → Cookie 优先，但需校验一致性
            # 实际校验在 LoginService.get_current_user 中完成
            request.state.auth_method = 'cookie_preferred'

        elif has_cookie:
            request.state.auth_method = 'cookie'
        elif has_bearer:
            request.state.auth_method = 'bearer'
        else:
            request.state.auth_method = 'none'

        response = await call_next(request)
        return response


def handle_middleware(app: FastAPI):
    """
    全局中间件处理
    """
    # 加载跨域中间件
    add_cors_middleware(app)
    # 加载全局加密中间件（对请求/响应体进行 AES-GCM 加密）
    app.add_middleware(EncryptionMiddleware)
    # 加载 CSRF 防护中间件
    app.add_middleware(CsrfMiddleware)
    # 加载 JWT+Cookie 冲突解决中间件
    app.add_middleware(AuthConflictMiddleware)
    # 加载gzip压缩中间件（压缩已加密的 JSON 响应）
    add_gzip_middleware(app)
    # 安全头加固中间件（最后注册以保证拦截所有响应）
    app.add_middleware(SecurityHeaderMiddleware)
