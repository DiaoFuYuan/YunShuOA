"""
蓝军收集（sc_ljsj）业务逻辑层

管理端能力：分页查询、详情（含附件）、代建新增、编辑、审查、软删除、导出。
"""
from typing import List, Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from exceptions.exception import ServiceException
from module_admin.dao.sc_dao.sc_collection_dao import ScCollectionDao
from module_admin.dao.sc_dao.sc_ljsj_dao import ScLjsjDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_ljsj_vo import (
    DeleteScLjsjModel,
    ReviewScLjsjModel,
    ScLjsjCreateModel,
    ScLjsjModel,
    ScLjsjPageQueryModel,
    ScLjsjUpdateModel,
)
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sc_service.sc_collection_service import (
    LJSJ_MAX_ATTACHMENTS,
    MODULE_LJSJ,
    ScCollectionService,
)
from utils.common_util import export_list2excel
from utils.log_util import logger



def _current_operator(current_user: Optional[CurrentUserModel]):
    """取当前操作人 (user_id, 姓名, 手机号)"""
    user = getattr(current_user, 'user', None)
    if user is None:
        return None, None, None
    display_name = user.real_name or user.nick_name or user.user_name
    return user.user_id, display_name, user.phonenumber


class ScLjsjService:
    """蓝军收集服务层"""

    @classmethod
    async def get_sc_ljsj_list_services(
        cls,
        query_db: AsyncSession,
        query_object: ScLjsjPageQueryModel,
        is_page: bool = False,
        timer: object = None,
    ):
        """分页查询蓝军收集列表，并为每行补充附件数量"""
        result = await ScLjsjDao.get_sc_ljsj_list(
            query_db, query_object, is_page, timer=timer
        )
        rows = getattr(result, 'rows', None)
        if rows:
            await ScCollectionService.fill_attachment_counts(query_db, MODULE_LJSJ, rows)
        return result

    @classmethod
    async def get_sc_ljsj_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条蓝军收集详情（含附件列表）"""
        detail = await ScLjsjDao.get_sc_ljsj_detail_by_id(query_db, row_id)
        if detail is None:
            return ScLjsjModel()
        model = ScLjsjModel.model_validate(detail)
        model.attachments = await ScCollectionService.load_attachment_models(
            query_db, MODULE_LJSJ, row_id
        )
        model.attachment_count = len(model.attachments or [])
        return model

    @classmethod
    async def add_sc_ljsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        page_object: ScLjsjCreateModel,
        current_user: Optional[CurrentUserModel] = None,
    ):
        """管理员代建蓝军收集记录（自动生成工单编号）"""
        operator_id, operator_name, operator_phone = _current_operator(current_user)

        info_type = (page_object.info_type or '').strip()
        info_name = (page_object.info_name or '').strip()
        info_brief = (page_object.info_brief or '').strip()
        if not info_type:
            raise ServiceException(message='信息类型不能为空')
        if not info_name:
            raise ServiceException(message='信息名称不能为空')
        if not info_brief:
            raise ServiceException(message='信息简述不能为空')

        effective_created_by = page_object.created_by or operator_id
        if not effective_created_by:
            raise ServiceException(message='无法确定提交人，请填写提交人用户ID')

        try:
            attachment_ids = await ScCollectionService.validate_attachment_ids(
                query_db, MODULE_LJSJ, page_object.attachment_file_ids or [],
                max_count=LJSJ_MAX_ATTACHMENTS,
            )
            receipt_no = await ScCollectionService.generate_receipt_no(
                query_db, 'ljsj'
            )
            # 所属部门：按提交人手机号反查 4 级部门全路径
            branch_name = await ScCollectionService.resolve_branch_name(
                query_db, page_object.created_by_phone or operator_phone
            )
            payload = ScLjsjModel(
                receipt_no=receipt_no,
                info_type=info_type,
                info_name=info_name,
                info_brief=info_brief,
                status='submitted',
                created_by=effective_created_by,
                created_by_name=(
                    page_object.created_by_name
                    or ('代建：' + operator_name if page_object.created_by and operator_name else operator_name)
                ),
                created_by_phone=page_object.created_by_phone or operator_phone,
                branch_name=branch_name,
                submitted_at=page_object.submitted_at or ScCollectionService.now(),
            )
            record = await ScLjsjDao.add_sc_ljsj(query_db, payload)
            if attachment_ids:
                await ScCollectionDao.bind_record(
                    query_db, MODULE_LJSJ, record.id, attachment_ids
                )
            await ScCollectionService.sync_record_attachment_paths(
                query_db, MODULE_LJSJ, record.id
            )
            await query_db.commit()
            return CrudResponseModel(
                is_success=True, message=f'新增成功，工单编号 {receipt_no}'
            )
        except Exception as e:
            await query_db.rollback()
            if isinstance(e, ServiceException):
                raise
            logger.exception(f'新增蓝军收集失败: {e}')
            raise ServiceException(message=f'新增失败：{e}') from e

    @classmethod
    async def edit_sc_ljsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        row_id: int,
        page_object: ScLjsjUpdateModel,
    ):
        """编辑蓝军收集记录（部分字段更新，可选择替换附件绑定）"""
        existing = await ScLjsjDao.get_sc_ljsj_detail_by_id(query_db, row_id)
        if existing is None:
            return CrudResponseModel(is_success=False, message='修改失败，数据不存在')

        payload = page_object.model_dump(
            exclude_unset=True, exclude={'attachment_file_ids'}
        )
        payload = {k: v for k, v in payload.items() if v is not None}
        if 'info_type' in payload:
            payload['info_type'] = str(payload['info_type']).strip()
        if 'info_name' in payload:
            payload['info_name'] = str(payload['info_name']).strip()
        if 'info_brief' in payload:
            payload['info_brief'] = str(payload['info_brief']).strip()

        try:
            if page_object.attachment_file_ids is not None:
                attachment_ids = await ScCollectionService.validate_attachment_ids(
                    query_db, MODULE_LJSJ, page_object.attachment_file_ids,
                    record_id=row_id, max_count=LJSJ_MAX_ATTACHMENTS,
                )
                await ScCollectionDao.bind_record(
                    query_db, MODULE_LJSJ, row_id, attachment_ids
                )
                await ScCollectionService.sync_record_attachment_paths(
                    query_db, MODULE_LJSJ, row_id
                )
            if payload:
                await ScLjsjDao.edit_sc_ljsj(query_db, row_id, payload)
            if not payload and page_object.attachment_file_ids is None:
                return CrudResponseModel(is_success=False, message='修改失败，无更新数据')
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='修改成功')
        except Exception as e:
            await query_db.rollback()
            if isinstance(e, ServiceException):
                raise
            logger.exception(f'修改蓝军收集失败: {e}')
            raise ServiceException(message=f'修改失败：{e}') from e

    @classmethod
    async def review_sc_ljsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        row_id: int,
        page_object: ReviewScLjsjModel,
        current_user: Optional[CurrentUserModel] = None,
    ):
        """审查蓝军收集记录（标记 reviewed / 退回 submitted）"""
        existing = await ScLjsjDao.get_sc_ljsj_detail_by_id(query_db, row_id)
        if existing is None:
            return CrudResponseModel(is_success=False, message='审查失败，数据不存在')

        operator_id, operator_name, _ = _current_operator(current_user)
        reviewed = page_object.reviewed is not False
        try:
            payload = {
                'status': 'reviewed' if reviewed else 'submitted',
                'review_remark': page_object.review_remark,
                'reviewed_by': operator_id if reviewed else None,
                'reviewed_by_name': operator_name if reviewed else None,
                'reviewed_at': ScCollectionService.now() if reviewed else None,
            }
            await ScLjsjDao.edit_sc_ljsj(query_db, row_id, payload)
            await query_db.commit()
            return CrudResponseModel(
                is_success=True, message='审查完成' if reviewed else '已退回未审查'
            )
        except Exception as e:
            await query_db.rollback()
            logger.exception(f'审查蓝军收集失败: {e}')
            raise ServiceException(message=f'审查失败：{e}') from e

    @classmethod
    async def delete_sc_ljsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        page_object: DeleteScLjsjModel,
    ):
        """物理删除蓝军收集记录，并回收其绑定附件"""
        if not page_object.ids:
            return CrudResponseModel(is_success=False, message='删除失败，ID为空')
        raw_ids = [item.strip() for item in str(page_object.ids).split(',') if item.strip()]
        try:
            ids = [int(item) for item in raw_ids]
        except ValueError:
            return CrudResponseModel(is_success=False, message='删除失败，ID格式错误')
        if not ids:
            return CrudResponseModel(is_success=False, message='删除失败，ID为空')

        try:
            deleted, storage_keys = await ScLjsjDao.delete_sc_ljsj(query_db, ids)
            await query_db.commit()
            # 物理文件在事务提交后删除；失败只记录日志，不回滚业务
            ScCollectionService.purge_local_files(storage_keys)
            return CrudResponseModel(
                is_success=True, message=f'删除成功，共 {deleted} 条'
            )
        except Exception as e:
            await query_db.rollback()
            logger.exception(f'删除蓝军收集失败: {e}')
            raise ServiceException(message=f'删除失败：{e}') from e

    @staticmethod
    async def export_sc_ljsj_list_services(data_list: List):
        """导出蓝军收集列表为 Excel"""
        columns = [
            'ID',
            '工单编号',
            '信息类型',
            '信息名称',
            '信息简述',
            '状态',
            '提交人',
            '提交人手机号',
            '所属部门',
            '提交时间',
            '审查人',
            '审查时间',
            '审查备注',
        ]
        new_data = []
        for item in data_list or []:
            status = item.get('status')
            new_data.append({
                'ID': item.get('id', ''),
                '工单编号': item.get('receipt_no', ''),
                '信息类型': item.get('info_type', ''),
                '信息名称': item.get('info_name', ''),
                '信息简述': item.get('info_brief', ''),
                '状态': '已审查' if status == 'reviewed' else '待审查',
                '提交人': item.get('created_by_name', ''),
                '提交人手机号': item.get('created_by_phone', ''),
                '所属部门': item.get('branch_name', '') or '',
                '提交时间': item.get('submitted_at', ''),
                '审查人': item.get('reviewed_by_name', ''),
                '审查时间': item.get('reviewed_at', ''),
                '审查备注': item.get('review_remark', ''),
            })
        return export_list2excel(columns, new_data)
