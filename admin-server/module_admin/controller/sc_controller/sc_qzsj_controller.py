"""
取证收集（sc_qzsj）API 路由

管理端：列表 / 详情（含附件）/ 代建新增 / 编辑 / 审查 / 软删除 / 导出。
小程序端提交的原始记录与附件由 Functions_web 负责，此处只做管理端读写。
"""
from fastapi import APIRouter, Depends, Form, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.aspect.scope_perm_auth import ensure_qzsj_type_permission
from module_admin.aspect.business_scope import parse_digit_ids
from module_admin.dao.sc_dao.sc_qzsj_dao import ScQzsjDao
from module_admin.entity.vo.sc_vo.sc_qzsj_vo import (
    DeleteScQzsjModel,
    ReviewScQzsjModel,
    ScQzsjCreateModel,
    ScQzsjPageQueryModel,
    ScQzsjUpdateModel,
)
from module_admin.service.sc_service.sc_qzsj_service import ScQzsjService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.common_util import bytes2file_response
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.request_timer import RequestTimer
from utils.response_util import ResponseUtil

scQzsjController = APIRouter(
    prefix='/system/sc_qzsj', dependencies=[Depends(LoginService.get_current_user)]
)


@scQzsjController.get(
    '/list',
    response_model=PageResponseModel,
)
async def get_sc_qzsj_list(
    request: Request,
    sc_qzsj_page_query: ScQzsjPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """分页查询取证收集记录列表"""
    # 宣传 / 办理 / 违规是三条独立的细粒度权限；未指定类型时只要有任一类权限即放行
    ensure_qzsj_type_permission(current_user, sc_qzsj_page_query.type, action='list')
    timer = RequestTimer()
    timer.mark('auth')
    result = await ScQzsjService.get_sc_qzsj_list_services(
        query_db, sc_qzsj_page_query, is_page=True, timer=timer
    )
    timer.mark('serialize')

    row_count = result.total if hasattr(result, 'total') else 0
    timer.log_summary(logger, row_count=row_count)

    response = ResponseUtil.success(model_content=result)
    response.headers['Server-Timing'] = timer.build_server_timing()
    response.headers['X-Request-ID'] = timer.request_id
    return response


@scQzsjController.get(
    '/{row_id}',
)
async def get_sc_qzsj_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """获取单条取证收集记录详情（含附件列表）"""
    detail = await ScQzsjService.get_sc_qzsj_detail_services(query_db, row_id)
    if getattr(detail, 'id', None):
        ensure_qzsj_type_permission(current_user, detail.type, action='query')
    return ResponseUtil.success(model_content=detail)


@scQzsjController.post(
    '',
)
@Log(title='取证收集管理', business_type=BusinessType.INSERT)
async def add_sc_qzsj(
    request: Request,
    add_data: ScQzsjCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """管理员代建取证收集记录"""
    ensure_qzsj_type_permission(current_user, add_data.type, action='add')
    add_result = await ScQzsjService.add_sc_qzsj_services(
        request, query_db, add_data, current_user
    )
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@scQzsjController.put(
    '/{row_id}',
)
@Log(title='取证收集管理', business_type=BusinessType.UPDATE)
async def edit_sc_qzsj(
    request: Request,
    row_id: int,
    edit_data: ScQzsjUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """编辑取证收集记录"""
    target_record = await ScQzsjDao.get_sc_qzsj_detail_by_id(query_db, row_id)
    if target_record is not None:
        ensure_qzsj_type_permission(current_user, target_record.type, action='edit')
    edit_result = await ScQzsjService.edit_sc_qzsj_services(
        request, query_db, row_id, edit_data
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scQzsjController.post(
    '/{row_id}/review',
)
@Log(title='取证收集管理', business_type=BusinessType.UPDATE)
async def review_sc_qzsj(
    request: Request,
    row_id: int,
    review_data: ReviewScQzsjModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """审查取证收集记录（标记已审查 / 退回未审查）"""
    target_record = await ScQzsjDao.get_sc_qzsj_detail_by_id(query_db, row_id)
    if target_record is not None:
        ensure_qzsj_type_permission(current_user, target_record.type, action='edit')
    review_result = await ScQzsjService.review_sc_qzsj_services(
        request, query_db, row_id, review_data, current_user
    )
    if review_result.is_success:
        logger.info(review_result.message)
        return ResponseUtil.success(msg=review_result.message)
    return ResponseUtil.failure(msg=review_result.message)


@scQzsjController.delete(
    '/{ids}',
)
@Log(title='取证收集管理', business_type=BusinessType.DELETE)
async def delete_sc_qzsj(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """软删除取证收集记录"""
    # 批量删除：逐条按记录类型校验
    target_records = await ScQzsjDao.get_sc_qzsj_by_ids(query_db, parse_digit_ids(ids))
    for record in target_records:
        ensure_qzsj_type_permission(current_user, record.type, action='remove')
    delete_result = await ScQzsjService.delete_sc_qzsj_services(
        request, query_db, DeleteScQzsjModel(ids=ids)
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


@scQzsjController.post(
    '/export',
)
@Log(title='取证收集管理', business_type=BusinessType.EXPORT)
async def export_sc_qzsj_list(
    request: Request,
    export_query: ScQzsjPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """导出取证收集记录 Excel"""
    ensure_qzsj_type_permission(current_user, export_query.type, action='list')
    export_query.page_num = 1
    export_query.page_size = 100000
    result = await ScQzsjService.get_sc_qzsj_list_services(
        query_db, export_query, is_page=False
    )
    rows = result if isinstance(result, list) else [dict(row) for row in (result or [])]
    export_result = await ScQzsjService.export_sc_qzsj_list_services(rows)
    logger.info('导出取证收集记录成功')
    return ResponseUtil.streaming(data=bytes2file_response(export_result))
