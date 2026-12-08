from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from module_admin.aspect.business_scope import GetBusinessScope, allow_if_branch_name, guard_scoped_record
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.jk_vo.jk_zxng_vo import JkZxngModel, JkZxngPageQueryModel
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.jk_service.jk_zxng_service import JkZxngService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil


jkZxngController = APIRouter(prefix='/system/jk_zxng')


@jkZxngController.get(
    '/list',
    response_model=PageResponseModel,
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_zxng:list'))],
)
async def get_jk_zxng_list(
    request: Request,
    jk_zxng_page_query: JkZxngPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_zxng_list_result = await JkZxngService.get_jk_zxng_list_services(
        query_db, jk_zxng_page_query, is_page=True, branch_name=scope.branch_name
    )
    logger.info('获取专线纳管列表成功')
    return ResponseUtil.success(model_content=jk_zxng_list_result)


@jkZxngController.get(
    '/export',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_zxng:list'))],
)
async def export_jk_zxng_list(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """导出 jk_zxng 全表数据为 CSV 文件（流式下载，支持大数据量）"""
    filename = f"专线纳管_{datetime.now().strftime('%Y%m%d%H%M%S')}.csv"
    headers = {'Content-Disposition': f"attachment; filename*=UTF-8''{quote(filename)}"}
    jk_zxng_export_result = JkZxngService.stream_jk_zxng_export_services(query_db, branch_name=scope.branch_name)
    logger.info('导出专线纳管数据成功')
    return StreamingResponse(jk_zxng_export_result, media_type='text/csv; charset=utf-8', headers=headers)


@jkZxngController.put(
    '/{row_id}',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_zxng:edit'))],
)
async def edit_jk_zxng(
    request: Request,
    row_id: int,
    edit_jk_zxng: JkZxngModel,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    """编辑专线纳管记录（部分更新：只更新传入字段）"""
    from module_admin.dao.jk_dao.jk_zxng_dao import JkZxngDao

    existing = await JkZxngDao.get_jk_zxng_detail_by_id(query_db, row_id)
    guard_result = guard_scoped_record(
        existing,
        allow_if_branch_name(scope, existing.district) if existing else False,
        missing_msg='记录不存在',
        forbidden_msg='无权修改其他分公司的专线纳管数据',
    )
    if guard_result:
        return guard_result
    if edit_jk_zxng.id is None:
        edit_jk_zxng.id = row_id
    edit_result = await JkZxngService.edit_jk_zxng_services(query_db, edit_jk_zxng)
    if edit_result.is_success:
        logger.info(f'编辑专线纳管记录成功，ID: {row_id}')
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@jkZxngController.get(
    '/{row_id}',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_zxng:list'))],
)
async def get_jk_zxng_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    from module_admin.dao.jk_dao.jk_zxng_dao import JkZxngDao

    jk_zxng_detail = await JkZxngDao.get_jk_zxng_detail_by_id(query_db, row_id)
    guard_result = guard_scoped_record(
        jk_zxng_detail,
        allow_if_branch_name(scope, jk_zxng_detail.district) if jk_zxng_detail else False,
        missing_msg='记录不存在',
        forbidden_msg='无权查看其他分公司的专线纳管数据',
    )
    if guard_result:
        return guard_result
    logger.info(f'获取专线纳管详情成功，ID: {row_id}')
    return ResponseUtil.success(data=jk_zxng_detail)
