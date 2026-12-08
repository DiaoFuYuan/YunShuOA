"""
弃降管理（sc_qjgl）API 路由
"""
import os
import re
from typing import Iterator

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.aspect.scope_perm_auth import (
    ensure_record_wifi_scope_permission,
    resolve_wifi_scope_permission,
)
from module_admin.aspect.business_scope import GetBusinessScope, guard_scoped_record, parse_digit_ids
from module_admin.service.sc_service.specialty_scope_guard import (
    record_add_in_specialty_scope,
    record_edit_move_ok,
    record_in_specialty_scope,
    specialty_params_for_record_table,
)
from module_admin.dao.sc_dao.sc_qjgl_dao import ScQjglDao
from module_admin.entity.vo.sc_vo.sc_qjgl_vo import (
    DeleteScQjglModel,
    ScQjglCreateModel,
    ScQjglPageQueryModel,
    ScQjglUpdateModel,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sc_service.sc_qjgl_service import ScQjglService
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

scQjglController = APIRouter(
    prefix="/system/sc_qjgl", dependencies=[Depends(LoginService.get_current_user)]
)


# qjgl 与 ckxs 字段同构（submitter_phone + wifi_data_id 双维度归属），
# specialty 口径（解包 / 守卫 / add 校验 / edit 搬移校验）直接复用 ckxs 的共享 helper


@scQjglController.get(
    "/list",
    response_model=PageResponseModel,
)
async def get_sc_qjgl_list(
    request: Request,
    sc_qjgl_page_query: ScQjglPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """分页查询弃降管理登记记录列表（非管理员自动按区县过滤）"""
    # 场景化/非场景化是两条独立的细粒度权限，按请求范围校验后再交给服务层过滤
    data_scope = resolve_wifi_scope_permission(
        current_user, "sc_qjgl", sc_qjgl_page_query.wifi_scope, action="list"
    )
    branch_name = scope.branch_name if scope.apply_scope else ""
    # 专业管理员（服务中心粒度）：叠加"关联点位属本中心 OR 提交人在白名单"口径；
    # 非 specialty 身份参数全空，行为不变（回退场景白名单=仅本人手机号 → 仅本人数据）
    specialty_center, specialty_block_all, district_variants, allowed_phones = (
        specialty_params_for_record_table(scope)
    )
    result = await ScQjglService.get_sc_qjgl_list_services(
        query_db, sc_qjgl_page_query, is_page=True, branch_name=branch_name,
        specialty_center=specialty_center, specialty_block_all=specialty_block_all,
        district_variants=district_variants, allowed_phones=allowed_phones,
        data_scope=data_scope,
    )
    logger.info("弃降管理列表获取成功")
    return ResponseUtil.success(model_content=result)


@scQjglController.get(
    "/{row_id}",
)
async def get_sc_qjgl_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """获取单条弃降管理登记记录详情"""
    detail = await ScQjglService.get_sc_qjgl_detail_services(query_db, row_id)
    # 按记录归属校验场景化/非场景化查看权限
    if detail.id:
        ensure_record_wifi_scope_permission(
            current_user, "sc_qjgl", detail.wifi_data_id, action="query"
        )
    # 专业管理员：提交人 OR 关联点位双维度守卫（回退场景=仅本人提交的记录）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            await record_in_specialty_scope(query_db, scope, detail) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权查看其他服务中心的数据",
        )
        if guard_result:
            return guard_result
    return ResponseUtil.success(model_content=detail)


@scQjglController.post(
    "",
)
@Log(title="弃降管理", business_type=BusinessType.INSERT)
async def add_sc_qjgl(
    request: Request,
    add_data: ScQjglCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """新增弃降管理登记记录"""
    # 新记录归属决定需要哪一条细粒度权限
    ensure_record_wifi_scope_permission(
        current_user, "sc_qjgl", add_data.wifi_data_id, action="add"
    )
    # 专业管理员：新记录归属校验（提交人在白名单 OR 关联点位属本中心，与查询口径对称）；
    # 回退场景仅允许登记本人名下的数据
    if scope.apply_scope and scope.scope_level == 'specialty':
        ok, err = await record_add_in_specialty_scope(query_db, scope, add_data)
        if not ok:
            return ResponseUtil.failure(msg=err)
    add_result = await ScQjglService.add_sc_qjgl_services(request, query_db, add_data)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@scQjglController.put(
    "/{row_id}",
)
@Log(title="弃降管理", business_type=BusinessType.UPDATE)
async def edit_sc_qjgl(
    request: Request,
    row_id: int,
    edit_data: ScQjglUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """更新弃降管理登记记录"""
    # 按记录自身归属校验编辑权限
    target_record = await ScQjglDao.get_sc_qjgl_detail_by_id(query_db, row_id)
    if target_record is not None:
        ensure_record_wifi_scope_permission(
            current_user, "sc_qjgl", target_record.wifi_data_id, action="edit"
        )
    # 专业管理员：先守卫记录归属（回退场景=仅本人提交的记录），
    # 再拦归属字段搬移（换提交人/换关联点位都不得越出本中心）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        detail = await ScQjglService.get_sc_qjgl_detail_services(query_db, row_id)
        guard_result = guard_scoped_record(
            detail if detail.id else None,
            await record_in_specialty_scope(query_db, scope, detail) if detail.id else False,
            missing_msg="记录不存在",
            forbidden_msg="无权操作其他服务中心的数据",
        )
        if guard_result:
            return guard_result
        ok, err = await record_edit_move_ok(query_db, scope, edit_data)
        if not ok:
            return ResponseUtil.failure(msg=err)
    edit_result = await ScQjglService.edit_sc_qjgl_services(
        request, query_db, row_id, edit_data, current_user=current_user
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scQjglController.delete(
    "/{ids}",
)
@Log(title="弃降管理", business_type=BusinessType.DELETE)
async def delete_sc_qjgl(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """删除弃降管理登记记录"""
    # 批量删除：逐条按记录归属校验删除权限
    target_records = await ScQjglDao.get_sc_qjgl_by_ids(query_db, parse_digit_ids(ids))
    for record in target_records:
        ensure_record_wifi_scope_permission(
            current_user, "sc_qjgl", record.wifi_data_id, action="remove"
        )
    # 专业管理员：批量 ids 先取记录再逐条守卫
    # （缺失 id 不在结果集中，静默跳过，与现有批量删除语义一致）
    if scope.apply_scope and scope.scope_level == 'specialty':
        records = await ScQjglDao.get_sc_qjgl_by_ids(query_db, parse_digit_ids(ids))
        for record in records:
            if not await record_in_specialty_scope(query_db, scope, record):
                return ResponseUtil.forbidden(msg="无权操作其他服务中心的数据")
    delete_model = DeleteScQjglModel(ids=ids)
    delete_result = await ScQjglService.delete_sc_qjgl_services(
        request, query_db, delete_model
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


# ═══════════════════════════════════════════════════════════════
# 文件下载（鉴权）—— 替代已移除的 /xcx_data/sc/qjgl 公开挂载
#
# 安全：所有下载端点均需登录校验 + 权限校验，已做路径穿越防护。
# <img>/<video> 标签通过 Session Cookie 自动鉴权，前端无需额外处理。
# ═══════════════════════════════════════════════════════════════

_QJGL_IMGS_DIR = "/opt/yunshuoa/xcx_data/sc/qjgl/imgs"
_QJGL_VIDEO_DIR = "/opt/yunshuoa/xcx_data/sc/qjgl/video"

# 确保目录存在
os.makedirs(_QJGL_IMGS_DIR, exist_ok=True)
os.makedirs(_QJGL_VIDEO_DIR, exist_ok=True)


def _safe_filename(filename: str) -> str:
    """路径穿越防护：仅取文件名，拒绝 . 和 .."""
    name = os.path.basename(filename)
    if not name or name in (".", ".."):
        raise ValueError("非法文件名")
    return name


_RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
_VIDEO_MIME = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".avi": "video/x-msvideo",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".mpg": "video/mpeg",
    ".mpeg": "video/mpeg",
    ".3gp": "video/3gpp",
}
_CHUNK = 1024 * 1024


def _iter_file_range(path: str, start: int, length: int) -> Iterator[bytes]:
    """按块读取文件指定区间，避免大视频一次性读进内存"""
    with open(path, "rb") as fh:
        fh.seek(start)
        remaining = length
        while remaining > 0:
            chunk = fh.read(min(_CHUNK, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _video_response(request: Request, file_path: str):
    """返回支持 HTTP Range 的视频响应

    WHY: Starlette 0.38 的 FileResponse 不处理 Range 头，
      · Safari 不发送/无法完成整段请求时会直接不能播放；
      · Chrome 拖动进度条会退回从头下载。
    因此这里手动实现 206 Partial Content（单区间），
    并声明 Accept-Ranges，让浏览器可以边下边播、任意 seek。
    """
    file_size = os.path.getsize(file_path)
    media_type = _VIDEO_MIME.get(
        os.path.splitext(file_path)[1].lower(), "application/octet-stream"
    )
    range_header = request.headers.get("range") or request.headers.get("Range")
    match = _RANGE_RE.match(range_header) if range_header else None

    if not match:
        return StreamingResponse(
            _iter_file_range(file_path, 0, file_size),
            media_type=media_type,
            headers={
                "Content-Length": str(file_size),
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, max-age=3600",
            },
        )

    start_raw, end_raw = match.group(1), match.group(2)
    if start_raw:
        start = int(start_raw)
        end = int(end_raw) if end_raw else file_size - 1
    else:
        # bytes=-N：请求末尾 N 字节
        suffix = int(end_raw or 0)
        start = max(file_size - suffix, 0)
        end = file_size - 1

    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        return StreamingResponse(
            iter(()),
            status_code=416,
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    length = end - start + 1
    return StreamingResponse(
        _iter_file_range(file_path, start, length),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(length),
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=3600",
        },
    )


@scQjglController.get(
    "/files/imgs/{filename}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_qjgl:list"))],
)
async def download_qjgl_image(
    request: Request,
    filename: str,
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """
    下载弃降管理现场照片（需鉴权）

    鉴权：Session Cookie（浏览器自动携带）或 Bearer Token。
    替代已移除的公开 /xcx_data/sc/qjgl/imgs/ 挂载。
    """
    _ = current_user
    try:
        safe_name = _safe_filename(filename)
    except ValueError:
        logger.warning(f"非法文件名请求: {filename}")
        return ResponseUtil.failure(msg="非法文件名")

    file_path = os.path.join(_QJGL_IMGS_DIR, safe_name)
    if not os.path.isfile(file_path):
        return ResponseUtil.failure(msg="文件不存在")

    return FileResponse(file_path)


@scQjglController.get(
    "/files/video/{filename}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_qjgl:list"))],
)
async def download_qjgl_video(
    request: Request,
    filename: str,
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """
    下载弃降管理现场视频（需鉴权）

    鉴权：Session Cookie（浏览器自动携带）或 Bearer Token。
    替代已移除的公开 /xcx_data/sc/qjgl/video/ 挂载。
    """
    _ = current_user
    try:
        safe_name = _safe_filename(filename)
    except ValueError:
        logger.warning(f"非法文件名请求: {filename}")
        return ResponseUtil.failure(msg="非法文件名")

    file_path = os.path.join(_QJGL_VIDEO_DIR, safe_name)
    if not os.path.isfile(file_path):
        return ResponseUtil.failure(msg="文件不存在")

    # 视频需要支持 Range：浏览器 <video> 才能边下边播 / 拖动进度
    return _video_response(request, file_path)
