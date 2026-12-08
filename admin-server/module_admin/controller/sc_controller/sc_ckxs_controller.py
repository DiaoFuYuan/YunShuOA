"""
触客蓄水信息登记（sc_ckxs）API 路由
"""
import os

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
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
from module_admin.dao.sc_dao.sc_ckxs_dao import ScCkxsDao
from module_admin.entity.vo.sc_vo.sc_ckxs_vo import (
    DeleteScCkxsModel,
    ScCkxsCreateModel,
    ScCkxsPageQueryModel,
    ScCkxsUpdateModel,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sc_service.sc_ckxs_service import ScCkxsService
from module_admin.service.sc_service.specialty_scope_guard import (
    record_add_in_specialty_scope,
    record_edit_move_ok,
    record_in_specialty_scope,
    specialty_params_for_record_table,
)
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

scCkxsController = APIRouter(
    prefix="/system/sc_ckxs", dependencies=[Depends(LoginService.get_current_user)]
)


@scCkxsController.get(
    "/list",
    response_model=PageResponseModel,
)
async def get_sc_ckxs_list(
    request: Request,
    sc_ckxs_page_query: ScCkxsPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """分页查询触客蓄水登记记录列表（非管理员自动按区县过滤）"""
    # 场景化/非场景化是两条独立的细粒度权限，按请求范围校验后再交给服务层过滤
    data_scope = resolve_wifi_scope_permission(
        current_user, "sc_ckxs", sc_ckxs_page_query.wifi_scope, action="list"
    )
    branch_name = scope.branch_name if scope.apply_scope else ""
    # 专业管理员（服务中心粒度）：叠加"关联点位属本中心 OR 提交人在白名单"口径；
    # 非 specialty 身份参数全空，行为不变（回退场景白名单=仅本人手机号 → 仅本人数据）
    specialty_center, specialty_block_all, district_variants, allowed_phones = (
        specialty_params_for_record_table(scope)
    )
    result = await ScCkxsService.get_sc_ckxs_list_services(
        query_db, sc_ckxs_page_query, is_page=True, branch_name=branch_name,
        specialty_center=specialty_center, specialty_block_all=specialty_block_all,
        district_variants=district_variants, allowed_phones=allowed_phones,
        data_scope=data_scope,
    )
    logger.info("触客蓄水列表获取成功")
    return ResponseUtil.success(model_content=result)


@scCkxsController.get(
    "/{row_id}",
)
async def get_sc_ckxs_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """获取单条触客蓄水登记记录详情"""
    detail = await ScCkxsService.get_sc_ckxs_detail_services(query_db, row_id)
    # 按记录归属校验场景化/非场景化查看权限
    if detail.id:
        ensure_record_wifi_scope_permission(
            current_user, "sc_ckxs", detail.wifi_data_id, action="query"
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


@scCkxsController.post(
    "",
)
@Log(title="触客蓄水管理", business_type=BusinessType.INSERT)
async def add_sc_ckxs(
    request: Request,
    add_data: ScCkxsCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """新增触客蓄水登记记录"""
    # 新记录归属决定需要哪一条细粒度权限
    ensure_record_wifi_scope_permission(
        current_user, "sc_ckxs", add_data.wifi_data_id, action="add"
    )
    # 专业管理员：新记录归属校验（提交人在白名单 OR 关联点位属本中心，与查询口径对称）；
    # 回退场景仅允许登记本人名下的数据；xcbj 式无归属人维度时回退一律拒绝
    if scope.apply_scope and scope.scope_level == 'specialty':
        ok, err = await record_add_in_specialty_scope(query_db, scope, add_data)
        if not ok:
            return ResponseUtil.failure(msg=err)
    add_result = await ScCkxsService.add_sc_ckxs_services(request, query_db, add_data)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@scCkxsController.put(
    "/{row_id}",
)
@Log(title="触客蓄水管理", business_type=BusinessType.UPDATE)
async def edit_sc_ckxs(
    request: Request,
    row_id: int,
    edit_data: ScCkxsUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """更新触客蓄水登记记录"""
    # 按记录自身归属校验编辑权限
    target_record = await ScCkxsDao.get_sc_ckxs_detail_by_id(query_db, row_id)
    if target_record is not None:
        ensure_record_wifi_scope_permission(
            current_user, "sc_ckxs", target_record.wifi_data_id, action="edit"
        )
    # 专业管理员：先守卫记录归属（回退场景=仅本人提交的记录），
    # 再拦归属字段搬移（换提交人/换关联点位都不得越出本中心）；其余身份不变
    if scope.apply_scope and scope.scope_level == 'specialty':
        detail = await ScCkxsService.get_sc_ckxs_detail_services(query_db, row_id)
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
    edit_result = await ScCkxsService.edit_sc_ckxs_services(
        request, query_db, row_id, edit_data, current_user=current_user
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scCkxsController.delete(
    "/{ids}",
)
@Log(title="触客蓄水管理", business_type=BusinessType.DELETE)
async def delete_sc_ckxs(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    """删除触客蓄水登记记录"""
    # 批量删除：逐条按记录归属校验删除权限
    target_records = await ScCkxsDao.get_sc_ckxs_by_ids(query_db, parse_digit_ids(ids))
    for record in target_records:
        ensure_record_wifi_scope_permission(
            current_user, "sc_ckxs", record.wifi_data_id, action="remove"
        )
    # 专业管理员：批量 ids 先取记录再逐条守卫
    # （缺失 id 不在结果集中，静默跳过，与现有批量删除语义一致）
    if scope.apply_scope and scope.scope_level == 'specialty':
        records = await ScCkxsDao.get_sc_ckxs_by_ids(query_db, parse_digit_ids(ids))
        for record in records:
            if not await record_in_specialty_scope(query_db, scope, record):
                return ResponseUtil.forbidden(msg="无权操作其他服务中心的数据")
    delete_model = DeleteScCkxsModel(ids=ids)
    delete_result = await ScCkxsService.delete_sc_ckxs_services(
        request, query_db, delete_model
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


# ═══════════════════════════════════════════════════════════════
# 文件下载（鉴权）—— 替代已移除的 /xcx_data/sc/ckxs 公开挂载
#
# 安全：所有下载端点均需登录校验 + 权限校验，已做路径穿越防护。
# <img>/<video> 标签通过 Session Cookie 自动鉴权，前端无需额外处理。
# ═══════════════════════════════════════════════════════════════

_CKXS_APP_IMGS_DIR = "/opt/yunshuoa/xcx_data/sc/ckxs/app_imgs"
_CKXS_WCSB_IMGS_DIR = "/opt/yunshuoa/xcx_data/sc/ckxs/wcsb_imgs"

# 确保目录存在
os.makedirs(_CKXS_APP_IMGS_DIR, exist_ok=True)
os.makedirs(_CKXS_WCSB_IMGS_DIR, exist_ok=True)


def _ckxs_safe_filename(filename: str) -> str:
    """路径穿越防护：仅取文件名，拒绝 . 和 .."""
    name = os.path.basename(filename)
    if not name or name in (".", ".."):
        raise ValueError("非法文件名")
    return name


@scCkxsController.get(
    "/files/app_imgs/{filename}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_ckxs:list"))],
)
async def download_ckxs_app_imgs(
    request: Request,
    filename: str,
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """
    下载 APP 图片（需鉴权）

    鉴权：Session Cookie（浏览器自动携带）或 Bearer Token。
    替代已移除的公开 /xcx_data/sc/ckxs/app_imgs/ 挂载。
    """
    _ = current_user
    try:
        safe_name = _ckxs_safe_filename(filename)
    except ValueError:
        logger.warning(f"非法文件名请求: {filename}")
        return ResponseUtil.failure(msg="非法文件名")

    file_path = os.path.join(_CKXS_APP_IMGS_DIR, safe_name)
    if not os.path.isfile(file_path):
        return ResponseUtil.failure(msg="文件不存在")

    return FileResponse(file_path)


@scCkxsController.get(
    "/files/wcsb_imgs/{filename}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:sc_ckxs:list"))],
)
async def download_ckxs_wcsb_imgs(
    request: Request,
    filename: str,
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """
    下载问查算比单文件（需鉴权）

    鉴权：Session Cookie（浏览器自动携带）或 Bearer Token。
    替代已移除的公开 /xcx_data/sc/ckxs/wcsb_imgs/ 挂载。
    """
    _ = current_user
    try:
        safe_name = _ckxs_safe_filename(filename)
    except ValueError:
        logger.warning(f"非法文件名请求: {filename}")
        return ResponseUtil.failure(msg="非法文件名")

    file_path = os.path.join(_CKXS_WCSB_IMGS_DIR, safe_name)
    if not os.path.isfile(file_path):
        return ResponseUtil.failure(msg="文件不存在")

    return FileResponse(file_path)
