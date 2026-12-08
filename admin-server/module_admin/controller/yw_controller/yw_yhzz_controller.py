"""
隐患整治追踪（yw_yhzz）API 路由
"""
import os
import secrets
import time
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.yw_do.yw_yhzz_vo import YwYhzzModel, YwYhzzPageQueryModel
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.yw_service.yw_yhzz_service import YwYhzzService
from utils.image_util import compress_image
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

ywYhzzController = APIRouter(
    prefix="/system/yw_yhzz", dependencies=[Depends(LoginService.get_current_user)]
)


@ywYhzzController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:list"))],
)
async def get_yw_yhzz_list(
    request: Request,
    yw_yhzz_page_query: YwYhzzPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    result = await YwYhzzService.get_yw_yhzz_list_services(
        query_db, yw_yhzz_page_query, is_page=True
    )
    logger.info("获取隐患整治列表成功")
    return ResponseUtil.success(model_content=result)


@ywYhzzController.get(
    "/{row_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:query"))],
)
async def get_yw_yhzz_detail(
    request: Request, row_id: int, query_db: AsyncSession = Depends(get_db)
):
    detail = await YwYhzzService.get_yw_yhzz_detail_services(query_db, row_id)
    return ResponseUtil.success(model_content=detail)


@ywYhzzController.post(
    "",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:add"))],
)
@Log(title="隐患整治管理", business_type=BusinessType.INSERT)
async def add_yw_yhzz(
    request: Request, add_data: YwYhzzModel, query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    add_result = await YwYhzzService.add_yw_yhzz_services(query_db, add_data)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@ywYhzzController.put(
    "/{row_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:edit"))],
)
@Log(title="隐患整治管理", business_type=BusinessType.UPDATE)
async def edit_yw_yhzz(
    request: Request, row_id: int, edit_data: YwYhzzModel, query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    edit_result = await YwYhzzService.edit_yw_yhzz_services(query_db, row_id, edit_data)
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@ywYhzzController.delete(
    "/{ids}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:remove"))],
)
@Log(title="隐患整治管理", business_type=BusinessType.DELETE)
async def delete_yw_yhzz(
    request: Request, ids: str, query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    delete_result = await YwYhzzService.delete_yw_yhzz_services(query_db, ids)
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


@ywYhzzController.post(
    "/template",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:list"))],
)
async def get_yw_yhzz_template(request: Request):
    template_result = await YwYhzzService.get_yw_yhzz_template_services()
    logger.info("获取隐患整治模板成功")
    from utils.common_util import bytes2file_response
    return ResponseUtil.streaming(data=bytes2file_response(template_result))


@ywYhzzController.post(
    "/export",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:list"))],
)
async def export_yw_yhzz_list(
    request: Request,
    yw_yhzz_page_query: YwYhzzPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
):
    filename = f"隐患整治_{datetime.now().strftime('%Y%m%d%H%M%S')}.csv"
    headers = {"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"}
    yw_yhzz_export_result = YwYhzzService.stream_yw_yhzz_export_services(
        query_db, yw_yhzz_page_query
    )
    logger.info("导出成功")
    return StreamingResponse(yw_yhzz_export_result, media_type="text/csv; charset=utf-8", headers=headers)


@ywYhzzController.post(
    "/importData",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:list"))],
)
async def import_yw_yhzz(
    request: Request,
    file: UploadFile = File(...),
    update_support: bool = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    batch_import_result = await YwYhzzService.batch_import_yw_yhzz_services(
        query_db, file, update_support
    )
    logger.info(batch_import_result.message)
    return ResponseUtil.success(msg=batch_import_result.message)


# ── 图片上传 / 下载 ──
YHZZ_IMAGE_DIR = "/opt/yunshuoa/xcx_data/yw/yhzz"
# 安全加固（2026-08-05）：不再使用公开的 /xcx_data/ 静态路径，
# 改为鉴权下载端点 /api/yw/system/yw_yhzz/image/{filename}
YHZZ_IMAGE_URL_PREFIX = "/api/yw/system/yw_yhzz/image"
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}

# 确保上传目录存在
os.makedirs(YHZZ_IMAGE_DIR, exist_ok=True)


@ywYhzzController.post(
    "/uploadImage",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:edit"))],
)
async def upload_yhzz_image(
    request: Request,
    file: UploadFile = File(...),
):
    """
    上传现场打卡图片，自动压缩至2MB以内
    返回鉴权下载路径（不再返回公开的 /xcx_data/ 静态地址）
    """
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        return ResponseUtil.failure(msg="仅支持 JPG/PNG/WebP 格式图片")

    raw_bytes = await file.read()
    if len(raw_bytes) == 0:
        return ResponseUtil.failure(msg="上传文件为空")

    # 压缩图片
    compressed, ext = compress_image(raw_bytes, max_size_mb=2.0)

    # 保存到磁盘
    filename = f"{int(time.time())}_{secrets.token_hex(6)}.{ext}"
    filepath = os.path.join(YHZZ_IMAGE_DIR, filename)
    with open(filepath, "wb") as f:
        f.write(compressed)

    url = f"{YHZZ_IMAGE_URL_PREFIX}/{filename}"
    logger.info(f"隐患整治图片上传成功: {url} ({len(raw_bytes)}→{len(compressed)} bytes)")
    return ResponseUtil.success(data={"url": url, "filename": filename})


@ywYhzzController.get(
    "/image/{filename}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:yw_yhzz:list"))],
)
async def download_yhzz_image(
    request: Request,
    filename: str,
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """
    下载现场打卡图片（需鉴权，支持 Session Cookie 或 Bearer Token）

    安全：仅登录用户可访问，已做路径穿越防护。
    鉴权方式：
    1. __Host-dash_session Cookie（<img> 标签自动携带）
    2. Authorization: Bearer <token>（API 调用）
    """
    # 路径穿越防护：只取文件名部分
    safe_name = os.path.basename(filename)
    if not safe_name or safe_name in (".", ".."):
        logger.warning(f"非法文件名请求: {filename}")
        return ResponseUtil.failure(msg="非法文件名")

    file_path = os.path.join(YHZZ_IMAGE_DIR, safe_name)
    if not os.path.isfile(file_path):
        return ResponseUtil.failure(msg="文件不存在")

    return FileResponse(file_path)
