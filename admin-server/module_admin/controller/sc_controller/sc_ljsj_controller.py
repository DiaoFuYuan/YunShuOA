"""
蓝军收集（sc_ljsj）API 路由

管理端：列表 / 详情（含附件）/ 代建新增 / 编辑 / 审查 / 软删除 / 导出。
小程序端提交的原始记录与附件由 Functions_web 负责，此处只做管理端读写。
"""
from fastapi import APIRouter, Depends, Form, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.sc_vo.sc_ljsj_vo import (
    DeleteScLjsjModel,
    ReviewScLjsjModel,
    ScLjsjCreateModel,
    ScLjsjPageQueryModel,
    ScLjsjUpdateModel,
)
from module_admin.service.sc_service.sc_ljsj_service import ScLjsjService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.common_util import bytes2file_response
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.request_timer import RequestTimer
from utils.response_util import ResponseUtil

scLjsjController = APIRouter(
    prefix='/system/sc_ljsj', dependencies=[Depends(LoginService.get_current_user)]
)


@scLjsjController.get(
    '/list',
    response_model=PageResponseModel,
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:list'))],
)
async def get_sc_ljsj_list(
    request: Request,
    sc_ljsj_page_query: ScLjsjPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """分页查询蓝军收集记录列表"""
    timer = RequestTimer()
    timer.mark('auth')
    result = await ScLjsjService.get_sc_ljsj_list_services(
        query_db, sc_ljsj_page_query, is_page=True, timer=timer
    )
    timer.mark('serialize')

    row_count = result.total if hasattr(result, 'total') else 0
    timer.log_summary(logger, row_count=row_count)

    response = ResponseUtil.success(model_content=result)
    response.headers['Server-Timing'] = timer.build_server_timing()
    response.headers['X-Request-ID'] = timer.request_id
    return response


@scLjsjController.get(
    '/{row_id}',
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:query'))],
)
async def get_sc_ljsj_detail(
    request: Request,
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
):
    """获取单条蓝军收集记录详情（含附件列表）"""
    detail = await ScLjsjService.get_sc_ljsj_detail_services(query_db, row_id)
    return ResponseUtil.success(model_content=detail)


@scLjsjController.post(
    '',
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:add'))],
)
@Log(title='蓝军收集管理', business_type=BusinessType.INSERT)
async def add_sc_ljsj(
    request: Request,
    add_data: ScLjsjCreateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """管理员代建蓝军收集记录"""
    add_result = await ScLjsjService.add_sc_ljsj_services(
        request, query_db, add_data, current_user
    )
    logger.info(add_result.message)
    return ResponseUtil.success(msg=add_result.message)


@scLjsjController.put(
    '/{row_id}',
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:edit'))],
)
@Log(title='蓝军收集管理', business_type=BusinessType.UPDATE)
async def edit_sc_ljsj(
    request: Request,
    row_id: int,
    edit_data: ScLjsjUpdateModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """编辑蓝军收集记录"""
    edit_result = await ScLjsjService.edit_sc_ljsj_services(
        request, query_db, row_id, edit_data
    )
    if edit_result.is_success:
        logger.info(edit_result.message)
        return ResponseUtil.success(msg=edit_result.message)
    return ResponseUtil.failure(msg=edit_result.message)


@scLjsjController.post(
    '/{row_id}/review',
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:edit'))],
)
@Log(title='蓝军收集管理', business_type=BusinessType.UPDATE)
async def review_sc_ljsj(
    request: Request,
    row_id: int,
    review_data: ReviewScLjsjModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """审查蓝军收集记录（标记已审查 / 退回未审查）"""
    review_result = await ScLjsjService.review_sc_ljsj_services(
        request, query_db, row_id, review_data, current_user
    )
    if review_result.is_success:
        logger.info(review_result.message)
        return ResponseUtil.success(msg=review_result.message)
    return ResponseUtil.failure(msg=review_result.message)


@scLjsjController.delete(
    '/{ids}',
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:remove'))],
)
@Log(title='蓝军收集管理', business_type=BusinessType.DELETE)
async def delete_sc_ljsj(
    request: Request,
    ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    """软删除蓝军收集记录"""
    delete_result = await ScLjsjService.delete_sc_ljsj_services(
        request, query_db, DeleteScLjsjModel(ids=ids)
    )
    if delete_result.is_success:
        logger.info(delete_result.message)
        return ResponseUtil.success(msg=delete_result.message)
    return ResponseUtil.failure(msg=delete_result.message)


@scLjsjController.post(
    '/export',
    dependencies=[Depends(CheckUserInterfaceAuth('system:sc_ljsj:list'))],
)
@Log(title='蓝军收集管理', business_type=BusinessType.EXPORT)
async def export_sc_ljsj_list(
    request: Request,
    export_query: ScLjsjPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
):
    """导出蓝军收集记录 Excel"""
    export_query.page_num = 1
    export_query.page_size = 100000
    result = await ScLjsjService.get_sc_ljsj_list_services(
        query_db, export_query, is_page=False
    )
    rows = result if isinstance(result, list) else [dict(row) for row in (result or [])]
    export_result = await ScLjsjService.export_sc_ljsj_list_services(rows)
    logger.info('导出蓝军收集记录成功')
    return ResponseUtil.streaming(data=bytes2file_response(export_result))
