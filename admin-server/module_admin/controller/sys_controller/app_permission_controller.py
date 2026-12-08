from fastapi import APIRouter, Depends, Request, Query
from sqlalchemy.ext.asyncio import AsyncSession
from config.get_db import get_db
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sys_service.app_permission_service import AppPermissionService
from module_admin.entity.vo.sys_vo.user_vo import UserPageQueryModel, CurrentUserModel
from module_admin.aspect.data_scope import GetDataScope
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from utils.response_util import ResponseUtil
from pydantic import BaseModel
from typing import List

appPermissionController = APIRouter(prefix='/system/auth-manage', dependencies=[Depends(LoginService.get_current_user)])
miniAppController = APIRouter(prefix='/apps', dependencies=[Depends(LoginService.get_current_user)])


class ToggleAuthModel(BaseModel):
    phonenumber: str
    app_id: str
    status: str


class BatchAuthByDeptModel(BaseModel):
    dept_id: int
    app_ids: List[str]
    status: str
    include_children: bool = True


class DeptAuthSummaryModel(BaseModel):
    dept_ids: List[int]
    include_children: bool = True


@appPermissionController.get('/list', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_auth_manage_list(
    request: Request,
    user_page_query: UserPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    """
    获取授权管理列表
    """
    result = await AppPermissionService.get_auth_manage_list_services(query_db, user_page_query, data_scope_sql)
    return ResponseUtil.success(model_content=result)


@appPermissionController.get('/apps', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_all_apps(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
):
    """
    获取所有应用列表
    """
    result = await AppPermissionService.get_all_apps_services(query_db)
    response = ResponseUtil.success(data=result)
    response.headers['Cache-Control'] = 'no-cache, no-store, must-revalidate, private'
    return response


@appPermissionController.put('/toggle', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit'))])
async def toggle_auth(
    request: Request,
    toggle_model: ToggleAuthModel,
    query_db: AsyncSession = Depends(get_db),
):
    """
    切换应用权限
    """
    result = await AppPermissionService.update_auth_services(
        query_db, toggle_model.phonenumber, toggle_model.app_id, toggle_model.status
    )
    if result['is_success']:
        return ResponseUtil.success(
            msg=result['message'],
            data={
                'phonenumber': result.get('phonenumber'),
                'app_id': result.get('app_id'),
                'status': result.get('status'),
            },
        )
    else:
        return ResponseUtil.error(msg=result['message'])


# 小程序端接口
@miniAppController.get('/list')
async def get_user_app_list(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """
    获取当前登录用户的应用列表（包含授权状态）
    """
    result = await AppPermissionService.get_app_list_for_user_services(query_db, current_user.user.user_id)
    return ResponseUtil.success(msg='success', data=result)


@appPermissionController.post('/batch-by-dept', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit'))])
async def batch_auth_by_dept(
    request: Request,
    batch_model: BatchAuthByDeptModel,
    query_db: AsyncSession = Depends(get_db),
):
    """
    按部门批量授权应用权限

    - **dept_id**: 部门ID
    - **app_ids**: 应用ID列表
    - **status**: 权限状态 ('0'启用, '1'禁用)
    - **include_children**: 是否包含子部门 (默认true)
    """
    result = await AppPermissionService.batch_auth_by_dept_services(
        query_db,
        batch_model.dept_id,
        batch_model.app_ids,
        batch_model.status,
        batch_model.include_children
    )
    if result['is_success']:
        return ResponseUtil.success(msg=result['message'], data=result.get('data'))
    else:
        return ResponseUtil.error(msg=result['message'])


@appPermissionController.post('/dept-auth-summary', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_dept_auth_summary(
    request: Request,
    summary_model: DeptAuthSummaryModel,
    query_db: AsyncSession = Depends(get_db),
):
    """
    获取部门授权状态汇总

    - **dept_ids**: 部门ID列表
    - **include_children**: 是否包含子部门 (默认true)
    """
    result = await AppPermissionService.get_dept_auth_summary_services(
        query_db,
        summary_model.dept_ids,
        summary_model.include_children
    )
    if result['is_success']:
        return ResponseUtil.success(data=result.get('data'))
    else:
        return ResponseUtil.error(msg=result['message'])
