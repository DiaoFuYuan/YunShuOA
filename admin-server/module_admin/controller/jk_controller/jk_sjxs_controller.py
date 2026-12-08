from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.business_scope import (
    GetBusinessScope,
    allow_if_branch_fields,
    allow_if_user_id,
    guard_scoped_batch_ids,
    guard_scoped_record,
)
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.jk_vo.jk_sjxs_vo import DeleteJkSjxsModel, JkSjxsModel, JkSjxsPageQueryModel
from module_admin.service.jk_service.jk_sjxs_service import JkSjxsService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from utils.common_util import bytes2file_response
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil


jkSjxsController = APIRouter(prefix='/system/jk_sjxs', dependencies=[Depends(LoginService.get_current_user)])


@jkSjxsController.get(
    '/list', response_model=PageResponseModel, dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:list'))]
)
async def get_jk_sjxs_list(
    request: Request,
    jk_sjxs_page_query: JkSjxsPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_sjxs_list_result = await JkSjxsService.get_jk_sjxs_list_services(
        query_db,
        jk_sjxs_page_query,
        is_page=True,
        allowed_user_ids=scope.allowed_user_ids if scope.apply_scope else None,
    )
    logger.info('获取成功')
    return ResponseUtil.success(model_content=jk_sjxs_list_result)


@jkSjxsController.post('', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:add'))])
@Log(title='商机管理', business_type=BusinessType.INSERT)
async def add_jk_sjxs(
    request: Request,
    add_jk_sjxs: JkSjxsModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    if add_jk_sjxs.user_id is None and current_user and current_user.user:
        add_jk_sjxs.user_id = current_user.user.user_id
    add_result = await JkSjxsService.add_jk_sjxs_services(request, query_db, add_jk_sjxs)
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@jkSjxsController.put('', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:edit'))])
@Log(title='商机管理', business_type=BusinessType.UPDATE)
async def edit_jk_sjxs(
    request: Request,
    edit_jk_sjxs: JkSjxsModel,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    if not edit_jk_sjxs.id:
        return ResponseUtil.failure(msg='修改失败，ID为空')
    existing = await JkSjxsService.get_jk_sjxs_detail_services(query_db, edit_jk_sjxs.id)
    # WHY: 商机数据最终按二级归属分公司收口；旧数据可能只有 user_id 或部分部门快照，因此两个条件都要兜底。
    guard_result = guard_scoped_record(
        existing if existing and existing.id else None,
        allow_if_user_id(scope, existing.user_id)
        or allow_if_branch_fields(scope, [existing.dept_l1, existing.dept_l2, existing.dept_l3, existing.dept_l4])
        if existing and existing.id else False,
        missing_msg='修改失败，数据不存在',
        forbidden_msg='无权修改其他分公司的商机数据',
    )
    if guard_result:
        return guard_result
    edit_result = await JkSjxsService.edit_jk_sjxs_services(request, query_db, edit_jk_sjxs)
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@jkSjxsController.delete('/{ids}', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:remove'))])
@Log(title='商机管理', business_type=BusinessType.DELETE)
async def delete_jk_sjxs(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    guard_result = await guard_scoped_batch_ids(
        ids,
        lambda row_id: JkSjxsService.get_jk_sjxs_detail_services(query_db, row_id),
        lambda detail: bool(detail and detail.id) and (
            allow_if_user_id(scope, detail.user_id)
            or allow_if_branch_fields(scope, [detail.dept_l1, detail.dept_l2, detail.dept_l3, detail.dept_l4])
        ),
        forbidden_msg='无权删除其他分公司的商机数据',
    )
    if guard_result:
        return guard_result
    delete_model = DeleteJkSjxsModel(ids=ids)
    delete_result = await JkSjxsService.delete_jk_sjxs_services(request, query_db, delete_model)
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


@jkSjxsController.post(
    '/export',
    dependencies=[Depends(CheckUserInterfaceAuth(['system:jk_sjxs:export', 'system:jk_sjxs:list']))],
)
@Log(title='商机管理', business_type=BusinessType.EXPORT)
async def export_jk_sjxs_list(
    request: Request,
    jk_sjxs_page_query: JkSjxsPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    jk_sjxs_query_result = await JkSjxsService.get_jk_sjxs_list_services(
        query_db,
        jk_sjxs_page_query,
        is_page=False,
        allowed_user_ids=scope.allowed_user_ids if scope.apply_scope else None,
    )
    jk_sjxs_export_result = await JkSjxsService.export_jk_sjxs_list_services(jk_sjxs_query_result)
    logger.info('导出成功')
    return ResponseUtil.streaming(data=bytes2file_response(jk_sjxs_export_result))


@jkSjxsController.post('/importData', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:import'))])
@Log(title='商机管理', business_type=BusinessType.IMPORT)
async def import_jk_sjxs(
    request: Request,
    file: UploadFile = File(...),
    update_support: bool = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    batch_import_result = await JkSjxsService.batch_import_jk_sjxs_services(
        query_db, file, update_support, current_user
    )
    logger.info(batch_import_result.message)
    return ResponseUtil.success(msg=batch_import_result.message)


@jkSjxsController.post('/importTemplate', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:import'))])
async def export_jk_sjxs_template(request: Request, query_db: AsyncSession = Depends(get_db)):
    jk_sjxs_import_template_result = await JkSjxsService.get_jk_sjxs_import_template_services()
    logger.info('获取成功')
    return ResponseUtil.streaming(data=bytes2file_response(jk_sjxs_import_template_result))


@jkSjxsController.get('/{id}', dependencies=[Depends(CheckUserInterfaceAuth('system:jk_sjxs:query'))])
async def get_jk_sjxs_detail(
    request: Request,
    id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_sjxs_detail = await JkSjxsService.get_jk_sjxs_detail_services(query_db, id)
    guard_result = guard_scoped_record(
        jk_sjxs_detail if jk_sjxs_detail and jk_sjxs_detail.id else None,
        allow_if_user_id(scope, jk_sjxs_detail.user_id)
        or allow_if_branch_fields(
            scope,
            [jk_sjxs_detail.dept_l1, jk_sjxs_detail.dept_l2, jk_sjxs_detail.dept_l3, jk_sjxs_detail.dept_l4],
        )
        if jk_sjxs_detail and jk_sjxs_detail.id else False,
        missing_msg='数据不存在',
        forbidden_msg='无权查看其他分公司的商机数据',
    )
    if guard_result:
        return guard_result
    return ResponseUtil.success(model_content=jk_sjxs_detail)
