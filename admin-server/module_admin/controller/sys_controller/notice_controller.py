from datetime import datetime
from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from pydantic_validation_decorator import ValidateFields
from sqlalchemy.ext.asyncio import AsyncSession
from config.enums import BusinessType
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.sys_vo.notice_vo import DeleteNoticeModel, NoticeModel, NoticePageQueryModel
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sys_service.notice_service import NoticeService
from utils.common_util import bytes2file_response
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil


noticeController = APIRouter(prefix='/system/notice', dependencies=[Depends(LoginService.get_current_user)])


@noticeController.get(
    '/list', response_model=PageResponseModel, dependencies=[Depends(CheckUserInterfaceAuth('system:notice:list'))]
)
async def get_system_notice_list(
    request: Request,
    notice_page_query: NoticePageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    # 获取分页数据
    notice_page_query_result = await NoticeService.get_notice_list_services(query_db, notice_page_query, is_page=True)
    logger.info('获取成功')

    return ResponseUtil.success(model_content=notice_page_query_result)


@noticeController.post('/importData', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:import'))])
@Log(title='通知公告', business_type=BusinessType.IMPORT)
async def batch_import_system_notice(
    request: Request,
    file: UploadFile = File(...),
    update_support: bool = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    batch_import_result = await NoticeService.batch_import_notice_services(query_db, file, update_support, current_user)
    logger.info(batch_import_result.message)

    return ResponseUtil.success(msg=batch_import_result.message)


@noticeController.post('/importTemplate', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:import'))])
async def export_system_notice_template(request: Request, query_db: AsyncSession = Depends(get_db)):
    template = await NoticeService.get_notice_import_template_services()
    logger.info('获取成功')

    return ResponseUtil.streaming(data=bytes2file_response(template))


@noticeController.post('/export', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:export'))])
@Log(title='通知公告', business_type=BusinessType.EXPORT)
async def export_system_notice_list(
    request: Request,
    notice_page_query: NoticePageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    notice_query_result = await NoticeService.get_notice_list_services(query_db, notice_page_query, is_page=False)
    notice_export_result = await NoticeService.export_notice_list_services(notice_query_result)
    logger.info('导出成功')

    return ResponseUtil.streaming(data=bytes2file_response(notice_export_result))


@noticeController.post('', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:add'))])
@ValidateFields(validate_model='add_notice')
@Log(title='通知公告', business_type=BusinessType.INSERT)
async def add_system_notice(
    request: Request,
    add_notice: NoticeModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    add_notice.create_by = current_user.user.phonenumber
    add_notice.create_time = datetime.now()
    add_notice.update_by = current_user.user.phonenumber
    add_notice.update_time = datetime.now()
    add_notice_result = await NoticeService.add_notice_services(query_db, add_notice)
    logger.info(add_notice_result.message)

    return ResponseUtil.success(msg=add_notice_result.message)


@noticeController.put('', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:edit'))])
@ValidateFields(validate_model='edit_notice')
@Log(title='通知公告', business_type=BusinessType.UPDATE)
async def edit_system_notice(
    request: Request,
    edit_notice: NoticeModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    edit_notice.update_by = current_user.user.phonenumber
    edit_notice.update_time = datetime.now()
    edit_notice_result = await NoticeService.edit_notice_services(query_db, edit_notice)
    logger.info(edit_notice_result.message)

    return ResponseUtil.success(msg=edit_notice_result.message)


@noticeController.put('/changeStatus', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:edit'))])
@Log(title='通知公告', business_type=BusinessType.UPDATE)
async def change_system_notice_status(
    request: Request,
    change_notice: NoticeModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    change_notice.update_by = current_user.user.phonenumber
    change_notice.update_time = datetime.now()
    change_notice_result = await NoticeService.change_notice_status_services(query_db, change_notice)
    logger.info(change_notice_result.message)

    return ResponseUtil.success(msg=change_notice_result.message)


@noticeController.delete('/{notice_ids}', dependencies=[Depends(CheckUserInterfaceAuth('system:notice:remove'))])
@Log(title='通知公告', business_type=BusinessType.DELETE)
async def delete_system_notice(request: Request, notice_ids: str, query_db: AsyncSession = Depends(get_db), current_user: CurrentUserModel = Depends(LoginService.get_current_user)):
    delete_notice = DeleteNoticeModel(notice_ids=notice_ids)
    delete_notice_result = await NoticeService.delete_notice_services(query_db, delete_notice)
    logger.info(delete_notice_result.message)

    return ResponseUtil.success(msg=delete_notice_result.message)


@noticeController.get(
    '/{notice_id}', response_model=NoticeModel, dependencies=[Depends(CheckUserInterfaceAuth('system:notice:query'))]
)
async def query_detail_system_post(request: Request, notice_id: int, query_db: AsyncSession = Depends(get_db)):
    notice_detail_result = await NoticeService.notice_detail_services(query_db, notice_id)
    logger.info(f'获取notice_id为{notice_id}的信息成功')

    return ResponseUtil.success(data=notice_detail_result)
