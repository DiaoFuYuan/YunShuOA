import json
import secrets
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from module_admin.aspect.business_scope import GetBusinessScope
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.jk_vo.jk_jkyw_vo import JkJkywPageQueryModel
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.jk_service.jk_jkyw_service import JkJkywService
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil
from utils.common_util import bytes2file_response


jkJkywController = APIRouter(prefix='/system/jk_jkyw')


@jkJkywController.get(
    '/list',
    response_model=PageResponseModel,
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def get_jk_jkyw_list(
    request: Request,
    jk_jkyw_page_query: JkJkywPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_jkyw_list_result = await JkJkywService.get_jk_jkyw_list_services(
        query_db, jk_jkyw_page_query, is_page=True, branch_name=scope.branch_name
    )
    logger.info('获取集团业务列表成功')
    return ResponseUtil.success(model_content=jk_jkyw_list_result)


@jkJkywController.get(
    '/summary',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def get_jk_jkyw_summary(
    request: Request,
    jk_jkyw_page_query: JkJkywPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    jk_jkyw_summary_result = await JkJkywService.get_jk_jkyw_summary_services(
        query_db, jk_jkyw_page_query, branch_name=scope.branch_name
    )
    logger.info('获取集团业务区县汇总成功')
    return ResponseUtil.success(data=jk_jkyw_summary_result)


@jkJkywController.get(
    '/company-summary',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def get_jk_jkyw_company_summary(
    request: Request,
    jk_jkyw_page_query: JkJkywPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    company_summary_result = await JkJkywService.get_jk_jkyw_company_summary_services(
        query_db, jk_jkyw_page_query, branch_name=scope.branch_name
    )
    logger.info('获取集团业务公司聚合汇总成功')
    return ResponseUtil.success(data=company_summary_result)


@jkJkywController.post(
    '/template',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def get_jk_jkyw_template(request: Request):
    template_result = await JkJkywService.get_jk_jkyw_template_services()
    logger.info('获取集团业务模板成功')
    return ResponseUtil.streaming(data=bytes2file_response(template_result))


@jkJkywController.post(
    '/export',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def export_jk_jkyw_list(
    request: Request,
    jk_jkyw_page_query: JkJkywPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    filename = f"集团业务_{datetime.now().strftime('%Y%m%d%H%M%S')}.csv"
    headers = {'Content-Disposition': f"attachment; filename*=UTF-8''{quote(filename)}"}
    jk_jkyw_export_result = JkJkywService.stream_jk_jkyw_export_services(
        query_db, jk_jkyw_page_query, branch_name=scope.branch_name
    )
    logger.info('导出成功')
    return StreamingResponse(jk_jkyw_export_result, media_type='text/csv; charset=utf-8', headers=headers)


@jkJkywController.post(
    '/exportTicket',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def create_jk_jkyw_export_ticket(
    request: Request,
    jk_jkyw_page_query: JkJkywPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    scope=Depends(GetBusinessScope()),
):
    ticket = secrets.token_urlsafe(24)
    ticket_payload = {
        'keyword': jk_jkyw_page_query.keyword,
        'permissions': current_user.permissions,
        'branch_name': scope.branch_name,
    }
    await request.app.state.redis.set(f'jk_jkyw_export_ticket:{ticket}', json.dumps(ticket_payload), ex=300)
    logger.info('生成集团业务导出票据成功')
    return ResponseUtil.success(data={'ticket': ticket})


@jkJkywController.get('/exportDownload')
async def export_jk_jkyw_download(
    request: Request,
    ticket: str = Query(...),
    query_db: AsyncSession = Depends(get_db),
):
    ticket_key = f'jk_jkyw_export_ticket:{ticket}'
    ticket_payload = await request.app.state.redis.get(ticket_key)
    if not ticket_payload:
        return ResponseUtil.failure(msg='导出链接已失效，请重新点击导出')
    await request.app.state.redis.delete(ticket_key)

    if isinstance(ticket_payload, bytes):
        ticket_payload = ticket_payload.decode('utf-8')
    ticket_data = json.loads(ticket_payload)
    permissions = ticket_data.get('permissions', [])
    if '*:*:*' not in permissions and 'system:jk_jkyw:list' not in permissions:
        return ResponseUtil.forbidden(msg='该用户无此接口权限')

    jk_jkyw_page_query = JkJkywPageQueryModel(keyword=ticket_data.get('keyword'))
    filename = f"集团业务_{datetime.now().strftime('%Y%m%d%H%M%S')}.csv"
    headers = {'Content-Disposition': f"attachment; filename*=UTF-8''{quote(filename)}"}
    jk_jkyw_export_result = JkJkywService.stream_jk_jkyw_export_services(
        query_db,
        jk_jkyw_page_query,
        branch_name=ticket_data.get('branch_name'),
    )
    logger.info('浏览器原生下载集团业务导出成功')
    return StreamingResponse(jk_jkyw_export_result, media_type='text/csv; charset=utf-8', headers=headers)


@jkJkywController.post(
    '/importData',
    dependencies=[Depends(LoginService.get_current_user), Depends(CheckUserInterfaceAuth('system:jk_jkyw:list'))],
)
async def import_jk_jkyw(
    request: Request,
    file: UploadFile = File(...),
    update_support: bool = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    batch_import_result = await JkJkywService.batch_import_jk_jkyw_services(
        query_db, file, update_support
    )
    logger.info(batch_import_result.message)
    return ResponseUtil.success(msg=batch_import_result.message)
