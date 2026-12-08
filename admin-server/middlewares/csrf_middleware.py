"""
CSRF 防护中间件

当使用 HttpOnly Cookie 会话时，浏览器自动携带身份 Cookie，
需要额外防护 CSRF 攻击。

方案：双重防护
A. CSRF Token：服务端生成 token，前端通过可读 Cookie 获取并在请求头回传
B. Origin/Referer 校验：严格校验请求来源

所有 GET 请求保证无状态修改行为（不修改数据）。
"""
import secrets
from typing import List, Optional

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from utils.log_util import logger

# ── 配置 ──
# 允许的 Origin（精确匹配，不含末尾斜杠）
ALLOWED_ORIGINS: List[str] = [
    "https://www.example.com",
    "http://localhost:8081",
    "http://localhost:8088",
    "http://127.0.0.1:8081",
    "http://127.0.0.1:8088",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]

# CSRF Token Cookie 名称
CSRF_COOKIE_NAME = "XSRF-TOKEN"
CSRF_HEADER_NAME = "X-CSRF-Token"

# 安全方法（不需要 CSRF 保护）
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

# 不需要 CSRF 保护的路径（登录/验证码/public）
CSRF_EXEMPT_PATHS = [
    "/api/sys/login",
    "/api/sys/captchaImage",
    "/api/sys/captcha/verify",
    "/api/sys/publicKey",
    "/api/sys/public/",
    "/api/sys/register",
    "/docs",
    "/redoc",
    "/openapi.json",
    "/api/sys/mfa/",
]


def generate_csrf_token() -> str:
    """生成 256-bit CSRF Token"""
    return secrets.token_hex(32)


class CsrfMiddleware(BaseHTTPMiddleware):
    """
    CSRF 防护中间件

    对 POST/PUT/PATCH/DELETE 请求进行双重验证：
    1. X-CSRF-Token 头 + Cookie 中的 XSRF-TOKEN 比对
    2. Origin / Referer 头校验（fallback）

    Session Cookie（__Host-dash_session）和 CSRF Token Cookie（XSRF-TOKEN）
    使用不同的 Cookie 名称，避免 CSRF Token 被自动携带。
    """

    async def dispatch(self, request: Request, call_next):
        # GET/HEAD/OPTIONS 无需 CSRF 保护
        if request.method in SAFE_METHODS:
            response = await call_next(request)
            # 首次访问时设置 CSRF Token Cookie（可读但不可通过 JS 发送）
            if CSRF_COOKIE_NAME not in request.cookies:
                token = generate_csrf_token()
                response.set_cookie(
                    key=CSRF_COOKIE_NAME,
                    value=token,
                    secure=True,
                    httponly=False,  # 前端可读取
                    samesite="strict",
                    path="/",
                    max_age=86400,  # 24 小时
                )
            return response

        # 豁免路径
        path = request.url.path
        for exempt in CSRF_EXEMPT_PATHS:
            if path.startswith(exempt) or path == exempt:
                return await call_next(request)

        # ── 双重校验 ──
        csrf_ok = False
        reason = ""

        # 方案 A：CSRF Token 比对
        cookie_token = request.cookies.get(CSRF_COOKIE_NAME)
        header_token = request.headers.get(CSRF_HEADER_NAME)
        if cookie_token and header_token:
            if secrets.compare_digest(cookie_token, header_token):
                csrf_ok = True
            else:
                reason = "CSRF token mismatch"

        # 方案 B：Origin/Referer 校验（fallback）
        if not csrf_ok:
            origin = request.headers.get("Origin")
            referer = request.headers.get("Referer")

            if origin:
                origin_normalized = origin.rstrip("/")
                if origin_normalized in ALLOWED_ORIGINS:
                    csrf_ok = True
                else:
                    reason = f"Origin not allowed: {origin}"
            elif referer:
                # Referer 校验（宽松匹配：域名匹配即可）
                referer_ok = False
                for allowed in ALLOWED_ORIGINS:
                    if referer.startswith(allowed):
                        referer_ok = True
                        break
                if referer_ok:
                    csrf_ok = True
                else:
                    reason = f"Referer not allowed: {referer[:80]}"
            else:
                reason = "No Origin or Referer header"

            # 额外：校验 Sec-Fetch-Site
            sec_fetch = request.headers.get("Sec-Fetch-Site", "").lower()
            if csrf_ok and sec_fetch == "cross-site":
                csrf_ok = False
                reason = "Sec-Fetch-Site is cross-site"

        if not csrf_ok:
            logger.warning(f"CSRF blocked: {request.method} {path} — {reason}")
            return JSONResponse(
                content={"code": 403, "msg": "CSRF validation failed", "success": False},
                status_code=403,
            )

        return await call_next(request)
