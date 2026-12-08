from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from config.get_db import get_db
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth, CheckRoleInterfaceAuth
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sys_service.sys_auth_service import SysAuthService
from utils.response_util import ResponseUtil


sysAuthController = APIRouter(prefix='/system/authorization', dependencies=[Depends(LoginService.get_current_user)])


class SavePermissionModel(BaseModel):
    permission_id: int | None = None
    identity_key: str
    permission_type: str
    resource_key: str
    resource_name: str
    action: str
    status: str


# ── 权限修改守卫：仅超级管理员和系统管理员可执行写操作，防止普通管理员提权 ──
_AUTH_WRITE_GUARD = Depends(CheckRoleInterfaceAuth(['admin', 'system_admin']))


@sysAuthController.get('/identities', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_identity_options(request: Request, query_db: AsyncSession = Depends(get_db)):
    result = await SysAuthService.get_identity_options(query_db)
    return ResponseUtil.success(data=result)


@sysAuthController.get('/list', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_identity_permissions(
    request: Request, identity_key: str = Query(...), query_db: AsyncSession = Depends(get_db)
):
    result = await SysAuthService.get_identity_permissions(query_db, identity_key)
    return ResponseUtil.success(data=result)


@sysAuthController.get('/schema', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_permission_schema(request: Request, query_db: AsyncSession = Depends(get_db)):
    result = await SysAuthService.get_permission_schema(query_db)
    return ResponseUtil.success(data=result)


@sysAuthController.post('/save', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit')), _AUTH_WRITE_GUARD])
async def save_identity_permission(
    request: Request, save_model: SavePermissionModel, query_db: AsyncSession = Depends(get_db)
):
    result = await SysAuthService.save_permission(
        query_db,
        identity_key=save_model.identity_key,
        permission_type=save_model.permission_type,
        resource_key=save_model.resource_key,
        resource_name=save_model.resource_name,
        action=save_model.action,
        status=save_model.status,
        permission_id=save_model.permission_id,
    )
    if not result.get('is_success'):
        # 未注册权限等校验失败统一返回 HTTP 400，禁止返回成功后静默忽略
        return JSONResponse(
            status_code=400,
            content={'code': 400, 'message': result.get('message', '保存失败')},
        )
    return ResponseUtil.success(msg=result['message'])


@sysAuthController.delete('/{permission_ids}', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit')), _AUTH_WRITE_GUARD])
async def delete_identity_permission(request: Request, permission_ids: str, query_db: AsyncSession = Depends(get_db)):
    result = await SysAuthService.delete_permissions(query_db, permission_ids)
    return ResponseUtil.success(msg=result['message'])


@sysAuthController.get('/access/{identity_key}', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_identity_access(request: Request, identity_key: str, query_db: AsyncSession = Depends(get_db)):
    result = await SysAuthService.get_identity_access_map(query_db, identity_key)
    return ResponseUtil.success(data=result)


@sysAuthController.get('/my-access')
async def get_current_user_access(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await SysAuthService.get_current_user_access(query_db, current_user)
    return ResponseUtil.success(data=result)


class SaveDataScopeModel(BaseModel):
    identity_key: str
    scope_type: str = '2'
    dept_ids: list[int] = []


@sysAuthController.get('/data-scope/{identity_key}', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def get_identity_data_scope(request: Request, identity_key: str, query_db: AsyncSession = Depends(get_db)):
    result = await SysAuthService.get_identity_data_scope(query_db, identity_key)
    return ResponseUtil.success(data=result)


@sysAuthController.put('/data-scope', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit')), _AUTH_WRITE_GUARD])
async def save_identity_data_scope(
    request: Request,
    payload: SaveDataScopeModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await SysAuthService.save_identity_data_scope(
        query_db, payload.identity_key, payload.scope_type, payload.dept_ids, update_by=current_user.user.phonenumber
    )
    return ResponseUtil.success(data=result, msg='数据范围已更新')


class SetUserDeptModel(BaseModel):
    user_id: int
    dept_id: int | None = None


@sysAuthController.get('/identity-users', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def search_identity_users(
    request: Request,
    identity_key: str = Query(...),
    keyword: str = Query(default=''),
    query_db: AsyncSession = Depends(get_db),
):
    result = await SysAuthService.search_identity_users(query_db, identity_key, keyword)
    return ResponseUtil.success(data=result)


@sysAuthController.put('/user-dept', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit')), _AUTH_WRITE_GUARD])
async def set_user_dept_scope(
    request: Request,
    payload: SetUserDeptModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await SysAuthService.set_user_dept_scope(
        query_db, payload.user_id, payload.dept_id, update_by=current_user.user.phonenumber
    )
    return ResponseUtil.success(data=result, msg='用户部门已更新')


class SetUserIdentityModel(BaseModel):
    user_id: int
    identity_key: str


@sysAuthController.get('/user-by-phone', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:list'))])
async def search_users_by_phone(
    request: Request,
    phone: str = Query(...),
    query_db: AsyncSession = Depends(get_db),
):
    result = await SysAuthService.search_users_by_phone(query_db, phone)
    return ResponseUtil.success(data=result)


@sysAuthController.put('/user-identity', dependencies=[Depends(CheckUserInterfaceAuth('system:auth:edit')), _AUTH_WRITE_GUARD])
async def set_user_identity(
    request: Request,
    payload: SetUserIdentityModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await SysAuthService.set_user_identity(
        query_db, payload.user_id, payload.identity_key, update_by=current_user.user.phonenumber
    )
    return ResponseUtil.success(data=result, msg='用户身份已更新')
