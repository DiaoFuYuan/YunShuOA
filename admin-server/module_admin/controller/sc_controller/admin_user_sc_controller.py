"""
市场部管理员用户（sys_admin_user_sc）API 路由
"""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.sc_vo.admin_user_sc_vo import (
    AdminUserScPageQueryModel,
    AdminUserScPasswordUpdateModel,
    AdminUserScUpdateModel,
    DeleteAdminUserScModel,
)
from module_admin.service.sc_service.admin_user_sc_service import AdminUserScService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.request_timer import RequestTimer
from utils.response_util import ResponseUtil

adminUserScController = APIRouter(
    prefix="/system/admin_user_sc",
    dependencies=[Depends(LoginService.get_current_user)],
)


@adminUserScController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckUserInterfaceAuth("system:admin_user_sc:list"))],
)
async def get_admin_user_sc_list(
    request: Request,
    admin_user_sc_page_query: AdminUserScPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """分页查询市场部管理员用户列表"""
    timer = RequestTimer()
    timer.mark("auth")

    result = await AdminUserScService.get_admin_user_sc_list_services(
        query_db, admin_user_sc_page_query, is_page=True, timer=timer
    )
    timer.mark("serialize")

    row_count = (
        result.total
        if hasattr(result, "total")
        else len(result.rows)
        if hasattr(result, "rows")
        else 0
    )
    timer.log_summary(logger, row_count=row_count)

    response = ResponseUtil.success(model_content=result)
    response.headers["Server-Timing"] = timer.build_server_timing()
    response.headers["X-Request-ID"] = timer.request_id
    return response


@adminUserScController.get(
    "/{user_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:admin_user_sc:query"))],
)
async def get_admin_user_sc_detail(
    request: Request,
    user_id: int,
    query_db: AsyncSession = Depends(get_db),
):
    """获取单个市场部管理员用户详情"""
    detail = await AdminUserScService.get_admin_user_sc_detail_services(
        query_db, user_id
    )
    return ResponseUtil.success(model_content=detail)


@adminUserScController.put(
    "/{user_id}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:admin_user_sc:edit"))],
)
@Log(title="市场部管理员管理", business_type=BusinessType.UPDATE)
async def edit_admin_user_sc(
    request: Request,
    user_id: int,
    edit_data: AdminUserScUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """更新市场部管理员用户"""
    edit_result = await AdminUserScService.edit_admin_user_sc_services(
        request, query_db, user_id, edit_data
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@adminUserScController.put(
    "/profile/updatePwd",
)
@Log(title="市场部管理员管理-修改自身密码", business_type=BusinessType.UPDATE)
async def change_admin_user_sc_profile_password(
    request: Request,
    password_data: AdminUserScPasswordUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """当前登录管理员修改自身密码（无需额外权限，仅限本人）"""
    edit_result = await AdminUserScService.change_self_password_services(
        query_db, current_user.user.user_id, password_data.password
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@adminUserScController.delete(
    "/{ids}",
    dependencies=[Depends(CheckUserInterfaceAuth("system:admin_user_sc:remove"))],
)
@Log(title="市场部管理员管理", business_type=BusinessType.DELETE)
async def delete_admin_user_sc(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """删除市场部管理员用户（软删除）"""
    delete_model = DeleteAdminUserScModel(ids=ids)
    delete_result = await AdminUserScService.delete_admin_user_sc_services(
        request, query_db, delete_model
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)
