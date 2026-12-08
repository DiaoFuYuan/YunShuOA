import io
from typing import List
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession
from exceptions.exception import ServiceException
from module_admin.dao.jk_dao.jk_workflow_dao import JkWorkflowDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.jk_vo.jk_workflow_vo import DeleteJkWorkflowModel, JkWorkflowModel, JkWorkflowPageQueryModel
from utils.common_util import export_list2excel


class JkWorkflowService:

    @classmethod
    async def get_jk_workflow_list_services(
        cls,
        query_db: AsyncSession,
        query_object: JkWorkflowPageQueryModel,
        is_page: bool = False,
        branch_name: str | None = None,
    ):
        result = await JkWorkflowDao.get_jk_workflow_list(query_db, query_object, is_page, branch_name=branch_name)
        return result

    @classmethod
    async def add_jk_workflow_services(cls, request: Request, query_db: AsyncSession, page_object: JkWorkflowModel):
        try:
            await JkWorkflowDao.add_jk_workflow_dao(query_db, page_object)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='新增成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_jk_workflow_services(cls, request: Request, query_db: AsyncSession, page_object: JkWorkflowModel):
        try:
            edit_jk_workflow = page_object.model_dump(exclude_unset=True, exclude={'create_time', 'update_time'})
            if not edit_jk_workflow.get('id'):
                raise ServiceException(message='缺少主键ID')
            await JkWorkflowDao.edit_jk_workflow_dao(query_db, edit_jk_workflow)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message='更新成功')
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_jk_workflow_services(cls, request: Request, query_db: AsyncSession, page_object: DeleteJkWorkflowModel):
        if page_object.ids:
            try:
                ids = page_object.ids.split(',')
                await JkWorkflowDao.delete_jk_workflow_dao(query_db, ids)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message='删除成功')
            except Exception as e:
                await query_db.rollback()
                raise e
        return CrudResponseModel(is_success=False, message='删除失败，ID为空')

    @classmethod
    async def get_jk_workflow_detail_services(cls, query_db: AsyncSession, id: int):
        jk_workflow = await JkWorkflowDao.get_jk_workflow_detail_by_id(query_db, id)
        return jk_workflow

    @staticmethod
    async def export_jk_workflow_list_services(jk_workflow_list: List):
        review_status_map = {
            'pending': '待审核',
            'approved': '已通过',
            'rejected': '已拒绝',
            'skipped': '已跳过',
        }

        columns = [
            'ID', '工单号', '业务类型', '提交人信息',
            '审核人1', '审核状态1', '审核人2', '审核状态2',
            '审核人3', '审核状态3', '审核人4', '审核状态4',
            '审核人5', '审核状态5', '审核人6', '审核状态6',
            '审核人7', '审核状态7', '审核人8', '审核状态8',
            '审核人9', '审核状态9', '审核人10', '审核状态10',
            '备注', '创建时间', '更新时间',
        ]

        data = []
        for item in (jk_workflow_list or []):
            row = {
                'ID': item.get('id', ''),
                '工单号': item.get('work_order_no', ''),
                '业务类型': item.get('business_type', ''),
                '提交人信息': item.get('submitter_info', ''),
                '备注': item.get('remark', ''),
                '创建时间': str(item.get('create_time', '')),
                '更新时间': str(item.get('update_time', '')),
            }
            for i in range(1, 11):
                row[f'审核人{i}'] = item.get(f'reviewer_{i}', '')
                status = item.get(f'review_status_{i}', '')
                row[f'审核状态{i}'] = review_status_map.get(status, status or '')
            data.append(row)

        return export_list2excel(columns, data)
