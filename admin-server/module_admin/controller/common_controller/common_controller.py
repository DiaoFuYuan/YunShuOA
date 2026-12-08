import mimetypes
import os
import base64
import re
from io import BytesIO
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, Request, status, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, Response, StreamingResponse
from PIL import Image
from pydantic import BaseModel
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from config.env import JwtConfig, UploadConfig
from config.get_db import get_db
from module_admin.entity.do.sys_do.user_do import SysUser
from module_admin.service.common_service.common_service import CommonService
from module_admin.service.sys_service.login_service import LoginService
from utils.log_util import logger
from utils.response_util import ResponseUtil

commonController = APIRouter(prefix='/common', dependencies=[Depends(LoginService.get_current_user)])
publicController = APIRouter(prefix='/public')

# ── AMap CDN 反向代理（解决客户端无法直连 webapi.amap.com 的问题） ──
import re
import time
import httpx

AMAP_CDN_BASE = "https://webapi.amap.com"

# 只允许代理 maps 主 SDK 及必要的 assets（不是无限制公开代理）
_AMAP_ALLOWED_PATH_PATTERN = re.compile(
    r"^(maps|v[\d.]+/(?:maps|css|js)|loca/[\w.]+|ui/[\d.]+/(?:main\.js|css/.+))$"
)

# 简易内存缓存（避免每个用户都实时回源高德 CDN）
_amap_cache: dict[str, tuple[float, bytes, str]] = {}
_AMAP_CACHE_TTL = 3600  # 1 小时
_AMAP_CACHE_MAX_SIZE = 10 * 1024 * 1024  # 单个响应最大缓存 10 MB

_amap_http_client: httpx.AsyncClient | None = None


def _get_amap_client() -> httpx.AsyncClient:
    global _amap_http_client
    if _amap_http_client is None:
        _amap_http_client = httpx.AsyncClient(
            base_url=AMAP_CDN_BASE,
            timeout=httpx.Timeout(connect=5.0, read=30.0, write=10.0, pool=5.0),
            follow_redirects=True,
            headers={"Referer": "https://webapi.amap.com/"},
        )
    return _amap_http_client


@publicController.api_route("/amap-proxy/{path:path}", methods=["GET", "HEAD", "OPTIONS"])
async def proxy_amap_cdn(request: Request, path: str):
    """反向代理 AMap JS SDK 资源（maps + ui + loca）。

    仅允许 maps、ui/*、loca/* 路径，上游固定为 https://webapi.amap.com。
    响应会按 MIME 类型缓存，避免每个用户都实时回源。
    """
    # ── 路径白名单 ──
    if not _AMAP_ALLOWED_PATH_PATTERN.match(path):
        return Response(status_code=403, content="Forbidden: path not allowed")

    client = _get_amap_client()
    target_url = f"/{path}"
    if request.url.query:
        target_url += f"?{request.url.query}"

    # ── 检查缓存 ──
    cache_key = target_url
    now = time.monotonic()
    cached = _amap_cache.get(cache_key)
    if cached is not None:
        cached_at, cached_body, cached_ct = cached
        if now - cached_at < _AMAP_CACHE_TTL:
            return Response(
                content=cached_body,
                status_code=200,
                headers={
                    "content-type": cached_ct,
                    "cache-control": f"public, max-age={_AMAP_CACHE_TTL}",
                    "access-control-allow-origin": "*",
                    "x-cache": "HIT",
                },
            )

    # ── 回源 ──
    headers = {}
    for key in ("if-modified-since", "if-none-match", "accept", "accept-encoding"):
        value = request.headers.get(key)
        if value:
            headers[key] = value

    try:
        upstream = await client.get(target_url, headers=headers)
    except httpx.ConnectTimeout:
        return Response(status_code=504, content="AMap CDN 连接超时")
    except httpx.ReadTimeout:
        return Response(status_code=504, content="AMap CDN 读取超时")
    except httpx.RequestError as exc:
        logger.warning(f"AMap 代理请求失败 {target_url}: {exc}")
        return Response(status_code=502, content=f"AMap proxy error")

    content = upstream.content
    # 修改响应正文后，不得继续转发原 Content-Length / Content-Encoding
    response_headers: dict[str, str] = {
        "content-type": upstream.headers.get("content-type", "application/javascript;charset=utf-8"),
        "access-control-allow-origin": "*",
    }

    # ── 缓存（仅成功响应且大小在限制内） ──
    if upstream.status_code == 200 and len(content) <= _AMAP_CACHE_MAX_SIZE:
        ct = response_headers["content-type"]
        _amap_cache[cache_key] = (now, content, ct)
        response_headers["x-cache"] = "MISS"

    return Response(
        content=content,
        status_code=upstream.status_code,
        headers=response_headers,
    )


@publicController.get('/avatar/{user_id}')
async def get_user_avatar(user_id: int, query_db: AsyncSession = Depends(get_db)):
    # 从 sys_user.avatar 字段获取头像路径/URL，从文件系统读取
    avatar_url = (
        await query_db.execute(
            select(SysUser.avatar).where(SysUser.user_id == user_id, SysUser.del_flag == '0').distinct()
        )
    ).scalar_one_or_none()
    if not avatar_url:
        return Response(status_code=status.HTTP_404_NOT_FOUND)

    # 尝试文件系统读取
    if avatar_url.startswith(UploadConfig.AVATAR_URL_PREFIX):
        filename = os.path.basename(avatar_url)
        file_path = os.path.join(UploadConfig.AVATAR_PATH, filename)
        if os.path.isfile(file_path):
            media_type, _ = mimetypes.guess_type(file_path)
            return StreamingResponse(
                open(file_path, 'rb'),
                media_type=media_type or 'image/jpeg',
                headers={'Cache-Control': 'public, max-age=86400'},
            )

    return Response(status_code=status.HTTP_404_NOT_FOUND)


@publicController.get('/qrcode')
async def get_public_qrcode(
    text: str = Query(),
    size: int = Query(default=260, ge=120, le=1024),
    margin: int = Query(default=2, ge=0, le=10),
    fmt: str = Query(default='base64', pattern='^(base64|png)$'),
):
    text = str(text or '').strip()
    size = int(size)
    margin = int(margin)

    try:
        import qrcode
    except Exception as e:
        logger.exception(f'二维码依赖加载失败: {e}')
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={'code': 503, 'msg': "二维码依赖未安装：请安装 Python 包 'qrcode[pil]'", 'data': None},
        )

    try:
        qr = qrcode.QRCode(
            error_correction=qrcode.constants.ERROR_CORRECT_M,
            box_size=10,
            border=margin,
        )
        qr.add_data(text)
        qr.make(fit=True)
        img = qr.make_image(fill_color='black', back_color='white').convert('RGB')
        img = img.resize((size, size))

        bio = BytesIO()
        img.save(bio, format='PNG')
        png_bytes = bio.getvalue()

        if fmt == 'png':
            return Response(content=png_bytes, media_type='image/png', headers={'Cache-Control': 'no-store'})

        data_url = f"data:image/png;base64,{base64.b64encode(png_bytes).decode('utf-8')}"
        return ResponseUtil.success(data={'data_url': data_url})
    except Exception as e:
        logger.exception(f'生成二维码失败: {e}')
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={'code': 500, 'msg': '生成二维码失败', 'data': None},
        )


@commonController.post('/upload')
async def common_upload(request: Request, file: UploadFile = File(...)):
    upload_result = await CommonService.upload_service(request, file)
    logger.info('上传成功')

    return ResponseUtil.success(model_content=upload_result.result)


@commonController.post('/uploadForEditor', dependencies=[Depends(LoginService.get_current_user)])
async def editor_upload(request: Request, base_url: str = Form(), file: UploadFile = File(...)):
    try:
        upload_result = await CommonService.upload_service(request, file)
        logger.info('上传成功')
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content=jsonable_encoder(
                {
                    'errno': 0,
                    'data': {'url': f'{base_url}{upload_result.result.file_name}'},
                }
            ),
        )
    except Exception as e:
        logger.exception(e)
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content=jsonable_encoder(
                {
                    'errno': 1,
                    'message': str(e),
                }
            ),
        )


@commonController.get('/download')
async def common_download(
    request: Request,
    background_tasks: BackgroundTasks,
    file_name: str = Query(alias='fileName'),
    delete: bool = Query(),
):
    download_result = await CommonService.download_services(background_tasks, file_name, delete)
    logger.info(download_result.message)

    return ResponseUtil.streaming(data=download_result.result)


@commonController.get('/download/resource')
async def common_download_resource(request: Request, resource: str = Query()):
    download_resource_result = await CommonService.download_resource_services(resource)
    logger.info(download_resource_result.message)

    return ResponseUtil.streaming(data=download_resource_result.result)
