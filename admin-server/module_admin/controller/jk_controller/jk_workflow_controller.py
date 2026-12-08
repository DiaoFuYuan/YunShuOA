from fastapi import APIRouter, Depends, Form, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.business_scope import (
    GetBusinessScope,
    allow_if_branch_name,
    guard_scoped_batch_ids,
    guard_scoped_record,
)
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.jk_vo.jk_workflow_vo import DeleteJkWorkflowModel, JkWorkflowModel, JkWorkflowPageQueryModel
from module_admin.service.jk_service.jk_workflow_service import JkWorkflowService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.common_util import bytes2file_response
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil


jkWorkflowController = APIRouter(prefix='/system/jk_workflow', dependencies=[Depends(LoginService.get_current_user)])


@jkWorkflowController.get(
    '/list', response_model=PageResponseModel, dependencies=[Depends(CheckUserInterfaceAuth('system:jk_workflow:list'))]
)
async def get_jk_workflow_list(
    request: Request,
    jk_workflow_page_query: JkWorkflowPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_workflow_list_result = await JkWorkflowService.get_jk_workflow_list_services(
        query_db, jk_workflow_page_query, is_page=True, branch_name=scope.branch_name
    )
    logger.info('获取成功')
    return ResponseUtil.success(model_content=jk_workflow_list_result)


@jkWorkflowController.post('', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_workflow:add'))])
@Log(title='工单流程管理', business_type=BusinessType.INSERT)
async def add_jk_workflow(
    request: Request,
    add_jk_workflow: JkWorkflowModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    add_result = await JkWorkflowService.add_jk_workflow_services(request, query_db, add_jk_workflow)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@jkWorkflowController.put('', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_workflow:edit'))])
@Log(title='工单流程管理', business_type=BusinessType.UPDATE)
async def edit_jk_workflow(
    request: Request,
    edit_jk_workflow: JkWorkflowModel,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    if not edit_jk_workflow.id:
        return ResponseUtil.failure(msg='缺少主键ID')
    jk_workflow_detail = await JkWorkflowService.get_jk_workflow_detail_services(query_db, edit_jk_workflow.id)
    guard_result = guard_scoped_record(
        jk_workflow_detail,
        allow_if_branch_name(scope, jk_workflow_detail.submitter_info) if jk_workflow_detail else False,
        missing_msg='记录不存在',
        forbidden_msg='无权修改其他分公司的工单流程数据',
    )
    if guard_result:
        return guard_result
    edit_result = await JkWorkflowService.edit_jk_workflow_services(request, query_db, edit_jk_workflow)
    logger.info(edit_result.message)
    return ResponseUtil.success(msg=edit_result.message)


@jkWorkflowController.delete(
    '/{ids}', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_workflow:remove'))]
)
@Log(title='工单流程管理', business_type=BusinessType.DELETE)
async def delete_jk_workflow(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    guard_result = await guard_scoped_batch_ids(
        ids,
        lambda row_id: JkWorkflowService.get_jk_workflow_detail_services(query_db, row_id),
        lambda detail: bool(detail and allow_if_branch_name(scope, detail.submitter_info)),
        forbidden_msg='无权删除其他分公司的工单流程数据',
    )
    if guard_result:
        return guard_result
    delete_result = await JkWorkflowService.delete_jk_workflow_services(request, query_db, DeleteJkWorkflowModel(ids=ids))
    logger.info(delete_result.message)
    return ResponseUtil.success(msg=delete_result.message)


@jkWorkflowController.post(
    '/export',
    dependencies=[Depends(CheckUserInterfaceAuth(['system:jk_workflow:export', 'system:jk_workflow:list']))],
)
@Log(title='工单流程管理', business_type=BusinessType.EXPORT)
async def export_jk_workflow_list(
    request: Request,
    jk_workflow_page_query: JkWorkflowPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    jk_workflow_query_result = await JkWorkflowService.get_jk_workflow_list_services(
        query_db, jk_workflow_page_query, is_page=False, branch_name=scope.branch_name
    )
    jk_workflow_export_result = await JkWorkflowService.export_jk_workflow_list_services(jk_workflow_query_result)
    logger.info('导出成功')
    return ResponseUtil.streaming(data=bytes2file_response(jk_workflow_export_result))


@jkWorkflowController.get('/{id}', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_workflow:query'))])
async def get_jk_workflow_detail(
    request: Request,
    id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_workflow_detail = await JkWorkflowService.get_jk_workflow_detail_services(query_db, id)
    guard_result = guard_scoped_record(
        jk_workflow_detail,
        allow_if_branch_name(scope, jk_workflow_detail.submitter_info) if jk_workflow_detail else False,
        missing_msg='记录不存在',
        forbidden_msg='无权查看其他分公司的工单流程数据',
    )
    if guard_result:
        return guard_result
    return ResponseUtil.success(model_content=jk_workflow_detail)
