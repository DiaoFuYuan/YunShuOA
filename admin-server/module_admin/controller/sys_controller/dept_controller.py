from datetime import datetime
from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from pydantic_validation_decorator import ValidateFields
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List
from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.data_scope import GetDataScope
from module_admin.aspect.interface_auth import CheckFormActionAuth, CheckUserInterfaceAuth
from module_admin.entity.vo.sys_vo.dept_vo import DeleteDeptModel, DeptModel, DeptQueryModel
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sys_service.dept_service import DeptService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.common_util import bytes2file_response
from utils.log_util import logger
from utils.response_util import ResponseUtil


deptController = APIRouter(prefix='/system/dept', dependencies=[Depends(LoginService.get_current_user)])


@deptController.get(
    '/list/exclude/{dept_id}',
    response_model=List[DeptModel],
    dependencies=[Depends(CheckUserInterfaceAuth('system:dept:list'))],
)
async def get_system_dept_tree_for_edit_option(
    request: Request,
    dept_id: int,
    query_db: AsyncSession = Depends(get_db),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    dept_query = DeptModel(dept_id=dept_id)
    dept_query_result = await DeptService.get_dept_for_edit_option_services(query_db, dept_query, data_scope_sql)
    logger.info('获取成功')

    return ResponseUtil.success(data=dept_query_result)


@deptController.get(
    '/list', response_model=List[DeptModel], dependencies=[Depends(CheckUserInterfaceAuth('system:dept:list'))]
)
async def get_system_dept_list(
    request: Request,
    dept_query: DeptQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    dept_query_result = await DeptService.get_dept_list_services(query_db, dept_query, data_scope_sql)
    logger.info('获取成功')

    return ResponseUtil.success(data=dept_query_result)


@deptController.post('/importData', dependencies=[Depends(CheckUserInterfaceAuth('system:dept:import'))])
@Log(title='部门管理', business_type=BusinessType.IMPORT)
async def batch_import_system_dept(
    request: Request,
    file: UploadFile = File(...),
    update_support: bool = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    batch_import_result = await DeptService.batch_import_dept_services(
        query_db, file, update_support, current_user, data_scope_sql
    )
    logger.info(batch_import_result.message)

    return ResponseUtil.success(msg=batch_import_result.message)


@deptController.post('/importTemplate', dependencies=[Depends(CheckUserInterfaceAuth('system:dept:import'))])
async def export_system_dept_template(request: Request, query_db: AsyncSession = Depends(get_db)):
    template = await DeptService.get_dept_import_template_services()
    logger.info('获取成功')

    return ResponseUtil.streaming(data=bytes2file_response(template))


@deptController.post('/export', dependencies=[Depends(CheckUserInterfaceAuth('system:dept:export'))])
@Log(title='部门管理', business_type=BusinessType.EXPORT)
async def export_system_dept_list(
    request: Request,
    dept_query: DeptQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    dept_query_result = await DeptService.get_dept_list_services(query_db, dept_query, data_scope_sql)
    dept_export_result = await DeptService.export_dept_list_services(dept_query_result)
    logger.info('导出成功')

    return ResponseUtil.streaming(data=bytes2file_response(dept_export_result))


@deptController.post(
    '',
    dependencies=[
        Depends(
            CheckFormActionAuth(
                tab_key='departments',
                form_key='dept_form',
                action='create',
                legacy_permission='system:dept:add',
            )
        )
    ],
)
@ValidateFields(validate_model='add_dept')
@Log(title='部门管理', business_type=BusinessType.INSERT)
async def add_system_dept(
    request: Request,
    add_dept: DeptModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    # 区县管理员仅允许在本人所属区县“市场部”节点及其下级下新增：
    # 区县由后端按用户部门树（二级归属分公司）推导，不信任前端 parent_id；
    # 超级管理员/系统管理员保留全范围新增
    if not await DeptService.check_dept_add_scope_services(query_db, current_user, add_dept.parent_id):
        return ResponseUtil.forbidden(msg='没有权限在该部门下新增部门')
    add_dept.create_by = current_user.user.phonenumber
    add_dept.create_time = datetime.now()
    add_dept.update_by = current_user.user.phonenumber
    add_dept.update_time = datetime.now()
    add_dept_result = await DeptService.add_dept_services(query_db, add_dept)
    logger.info(add_dept_result.message)

    return ResponseUtil.success(data=add_dept_result)


@deptController.put('', dependencies=[Depends(CheckUserInterfaceAuth('system:dept:edit'))])
@ValidateFields(validate_model='edit_dept')
@Log(title='部门管理', business_type=BusinessType.UPDATE)
async def edit_system_dept(
    request: Request,
    edit_dept: DeptModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    if not current_user.user.admin:
        await DeptService.check_dept_data_scope_services(query_db, edit_dept.dept_id, data_scope_sql)
    edit_dept.update_by = current_user.user.phonenumber
    edit_dept.update_time = datetime.now()
    edit_dept_result = await DeptService.edit_dept_services(query_db, edit_dept)
    logger.info(edit_dept_result.message)

    return ResponseUtil.success(msg=edit_dept_result.message)


@deptController.delete('/{dept_ids}', dependencies=[Depends(CheckUserInterfaceAuth('system:dept:remove'))])
@Log(title='部门管理', business_type=BusinessType.DELETE)
async def delete_system_dept(
    request: Request,
    dept_ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    dept_id_list = dept_ids.split(',') if dept_ids else []
    if dept_id_list:
        for dept_id in dept_id_list:
            if not current_user.user.admin:
                await DeptService.check_dept_data_scope_services(query_db, int(dept_id), data_scope_sql)
    delete_dept = DeleteDeptModel(dept_ids=dept_ids)
    delete_dept.update_by = current_user.user.phonenumber
    delete_dept.update_time = datetime.now()
    delete_dept_result = await DeptService.delete_dept_services(query_db, delete_dept)
    logger.info(delete_dept_result.message)

    return ResponseUtil.success(msg=delete_dept_result.message)


@deptController.get(
    '/{dept_id}', response_model=DeptModel, dependencies=[Depends(CheckUserInterfaceAuth('system:dept:query'))]
)
async def query_detail_system_dept(
    request: Request,
    dept_id: int,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    if not current_user.user.admin:
        await DeptService.check_dept_data_scope_services(query_db, dept_id, data_scope_sql)
    detail_dept_result = await DeptService.dept_detail_services(query_db, dept_id)
    logger.info(f'获取dept_id为{dept_id}的信息成功')

    return ResponseUtil.success(data=detail_dept_result)
