"""
取证收集（sc_qzsj）业务逻辑层

管理端能力：分页查询、详情（含附件）、代建新增、编辑、审查、软删除、导出。

关键业务规则：type 决定哪些字段有效，与当前 type 无关的字段一律写 NULL，
避免切换类型前录入的隐藏字段混入业务数据（与小程序端保持一致）。
"""
from typing import List, Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from exceptions.exception import ServiceException
from module_admin.dao.sc_dao.sc_collection_dao import ScCollectionDao
from module_admin.dao.sc_dao.sc_qzsj_dao import ScQzsjDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_qzsj_vo import (
    QZSJ_EVIDENCE_FIELDS,
    QZSJ_PROPAGANDA_FIELDS,
    QZSJ_TYPE_LABELS,
    DeleteScQzsjModel,
    ReviewScQzsjModel,
    ScQzsjCreateModel,
    ScQzsjModel,
    ScQzsjPageQueryModel,
    ScQzsjUpdateModel,
)
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sc_service.sc_collection_service import (
    MODULE_QZSJ,
    QZSJ_MAX_ATTACHMENTS,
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


def _normalized_fields(qzsj_type: str, values: dict) -> dict:
    """按 type 归零无关字段：宣传取证只保留宣传字段，办理/违规取证只保留取证字段

    违规取证不适用 `related_clause`，统一置空（与小程序端保持同一口径）。
    """
    payload = dict(values)
    if qzsj_type == 'propaganda':
        for field in QZSJ_EVIDENCE_FIELDS:
            payload[field] = None
    else:
        for field in QZSJ_PROPAGANDA_FIELDS:
            payload[field] = None
        if qzsj_type == 'violation':
            payload['related_clause'] = None
    return payload


class ScQzsjService:
    """取证收集服务层"""

    @classmethod
    async def get_sc_qzsj_list_services(
        cls,
        query_db: AsyncSession,
        query_object: ScQzsjPageQueryModel,
        is_page: bool = False,
        timer: object = None,
    ):
        """分页查询取证收集列表，并为每行补充附件数量与类型中文名"""
        result = await ScQzsjDao.get_sc_qzsj_list(
            query_db, query_object, is_page, timer=timer
        )
        rows = getattr(result, 'rows', None)
        if rows:
            await ScCollectionService.fill_attachment_counts(query_db, MODULE_QZSJ, rows)
            for row in rows:
                row['type_label'] = QZSJ_TYPE_LABELS.get(row.get('type'), row.get('type'))
        return result

    @classmethod
    async def get_sc_qzsj_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条取证收集详情（含附件列表）"""
        detail = await ScQzsjDao.get_sc_qzsj_detail_by_id(query_db, row_id)
        if detail is None:
            return ScQzsjModel()
        model = ScQzsjModel.model_validate(detail)
        model.type_label = QZSJ_TYPE_LABELS.get(model.type, model.type)
        model.attachments = await ScCollectionService.load_attachment_models(
            query_db, MODULE_QZSJ, row_id
        )
        model.attachment_count = len(model.attachments or [])
        return model

    @classmethod
    async def add_sc_qzsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        page_object: ScQzsjCreateModel,
        current_user: Optional[CurrentUserModel] = None,
    ):
        """管理员代建取证收集记录（自动生成工单编号）"""
        operator_id, operator_name, operator_phone = _current_operator(current_user)

        qzsj_type = (page_object.type or '').strip()
        if not qzsj_type:
            raise ServiceException(message='取证类型不能为空')

        values = page_object.model_dump(
            exclude={
                'attachment_file_ids', 'created_by', 'created_by_name',
                'created_by_phone',
            }
        )
        values['collected_at'] = page_object.collected_at or ScCollectionService.now()
        values['submitted_at'] = page_object.submitted_at or ScCollectionService.now()
        for field in QZSJ_PROPAGANDA_FIELDS + QZSJ_EVIDENCE_FIELDS:
            raw = values.get(field)
            values[field] = raw.strip() if isinstance(raw, str) else raw
        values = _normalized_fields(qzsj_type, values)

        if qzsj_type == 'propaganda':
            if not (values.get('category') or '').strip():
                raise ServiceException(message='宣传取证必须填写宣传类别')
            if not (values.get('location') or '').strip():
                raise ServiceException(message='宣传取证必须填写取证地点')
        else:
            if not (values.get('reported_from') or '').strip():
                raise ServiceException(message='必须填写举报来源（DX/LT）')
            if not (values.get('report_type') or '').strip():
                raise ServiceException(message='必须填写举报类型')
            if not (values.get('appeal_number') or '').strip():
                raise ServiceException(message='必须填写申诉号码')

        effective_created_by = page_object.created_by or operator_id
        if not effective_created_by:
            raise ServiceException(message='无法确定提交人，请填写提交人用户ID')

        try:
            # 管理端代建（补录/纠错）不强制要求附件：管理端没有上传入口，
            # 附件仍由小程序端采集；此处只校验上限与附件合法性。
            attachment_ids = await ScCollectionService.validate_attachment_ids(
                query_db, MODULE_QZSJ, page_object.attachment_file_ids or [],
                min_count=0, max_count=QZSJ_MAX_ATTACHMENTS,
            )
            receipt_no = await ScCollectionService.generate_receipt_no(
                query_db, 'qzsj'
            )
            # 所属部门：按提交人手机号反查 4 级部门全路径
            branch_name = await ScCollectionService.resolve_branch_name(
                query_db, page_object.created_by_phone or operator_phone
            )
            payload = ScQzsjModel(
                **values,
                receipt_no=receipt_no,
                status='submitted',
                created_by=effective_created_by,
                created_by_name=(
                    page_object.created_by_name
                    or ('代建：' + operator_name if page_object.created_by and operator_name else operator_name)
                ),
                created_by_phone=page_object.created_by_phone or operator_phone,
                branch_name=branch_name,
            )
            record = await ScQzsjDao.add_sc_qzsj(query_db, payload)
            await ScCollectionDao.bind_record(
                query_db, MODULE_QZSJ, record.id, attachment_ids
            )
            await ScCollectionService.sync_record_attachment_paths(
                query_db, MODULE_QZSJ, record.id
            )
            await query_db.commit()
            return CrudResponseModel(
                is_success=True, message=f'新增成功，工单编号 {receipt_no}'
            )
        except Exception as e:
            await query_db.rollback()
            if isinstance(e, ServiceException):
                raise
            logger.exception(f'新增取证收集失败: {e}')
            raise ServiceException(message=f'新增失败：{e}') from e

    @classmethod
    async def edit_sc_qzsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        row_id: int,
        page_object: ScQzsjUpdateModel,
    ):
        """编辑取证收集记录（部分字段更新，可选择替换附件绑定）"""
        existing = await ScQzsjDao.get_sc_qzsj_detail_by_id(query_db, row_id)
        if existing is None:
            return CrudResponseModel(is_success=False, message='修改失败，数据不存在')

        payload = page_object.model_dump(
            exclude_unset=True, exclude={'attachment_file_ids'}
        )
        payload = {k: v for k, v in payload.items() if v is not None}
        for key, value in list(payload.items()):
            if isinstance(value, str):
                payload[key] = value.strip()
        # type 未提交时沿用原值，保证归一化口径一致
        effective_type = payload.get('type') or existing.type
        payload = _normalized_fields(effective_type, payload)
        payload = {k: v for k, v in payload.items() if v is not None or k in (
            QZSJ_PROPAGANDA_FIELDS + QZSJ_EVIDENCE_FIELDS
        )}

        try:
            if page_object.attachment_file_ids is not None:
                attachment_ids = await ScCollectionService.validate_attachment_ids(
                    query_db, MODULE_QZSJ, page_object.attachment_file_ids,
                    record_id=row_id, max_count=QZSJ_MAX_ATTACHMENTS,
                )
                await ScCollectionDao.bind_record(
                    query_db, MODULE_QZSJ, row_id, attachment_ids
                )
                await ScCollectionService.sync_record_attachment_paths(
                    query_db, MODULE_QZSJ, row_id
                )
            if payload:
                await ScQzsjDao.edit_sc_qzsj(query_db, row_id, payload)
            if not payload and page_object.attachment_file_ids is None:
                return CrudResponseModel(is_success=False, message='修改失败，无更新数据')
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='修改成功')
        except Exception as e:
            await query_db.rollback()
            if isinstance(e, ServiceException):
                raise
            logger.exception(f'修改取证收集失败: {e}')
            raise ServiceException(message=f'修改失败：{e}') from e

    @classmethod
    async def review_sc_qzsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        row_id: int,
        page_object: ReviewScQzsjModel,
        current_user: Optional[CurrentUserModel] = None,
    ):
        """审查取证收集记录（标记 reviewed / 退回 submitted）"""
        existing = await ScQzsjDao.get_sc_qzsj_detail_by_id(query_db, row_id)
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
            await ScQzsjDao.edit_sc_qzsj(query_db, row_id, payload)
            await query_db.commit()
            return CrudResponseModel(
                is_success=True, message='审查完成' if reviewed else '已退回未审查'
            )
        except Exception as e:
            await query_db.rollback()
            logger.exception(f'审查取证收集失败: {e}')
            raise ServiceException(message=f'审查失败：{e}') from e

    @classmethod
    async def delete_sc_qzsj_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        page_object: DeleteScQzsjModel,
    ):
        """物理删除取证收集记录，并回收其绑定附件"""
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
            deleted, storage_keys = await ScQzsjDao.delete_sc_qzsj(query_db, ids)
            await query_db.commit()
            # 物理文件在事务提交后删除；失败只记录日志，不回滚业务
            ScCollectionService.purge_local_files(storage_keys)
            return CrudResponseModel(
                is_success=True, message=f'删除成功，共 {deleted} 条'
            )
        except Exception as e:
            await query_db.rollback()
            logger.exception(f'删除取证收集失败: {e}')
            raise ServiceException(message=f'删除失败：{e}') from e

    @staticmethod
    async def export_sc_qzsj_list_services(data_list: List):
        """导出现证收集列表为 Excel"""
        columns = [
            'ID',
            '工单编号',
            '取证类型',
            '取证时间',
            '宣传类别',
            '取证地点',
            '现场反馈',
            '举报来源',
            '举报类型',
            '申诉号码',
            '举报问题说明',
            '凭证定位要点',
            '相关条例',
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
            qzsj_type = item.get('type')
            new_data.append({
                'ID': item.get('id', ''),
                '工单编号': item.get('receipt_no', ''),
                '取证类型': QZSJ_TYPE_LABELS.get(qzsj_type, qzsj_type or ''),
                '取证时间': item.get('collected_at', ''),
                '宣传类别': item.get('category', ''),
                '取证地点': item.get('location', ''),
                '现场反馈': item.get('feedback', ''),
                '举报来源': item.get('reported_from', ''),
                '举报类型': item.get('report_type', ''),
                '申诉号码': item.get('appeal_number', ''),
                '举报问题说明': item.get('report_problem', ''),
                '凭证定位要点': item.get('evidence_point', ''),
                '相关条例': item.get('related_clause', ''),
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
