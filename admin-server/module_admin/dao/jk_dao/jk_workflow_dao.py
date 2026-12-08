from typing import Optional

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from module_admin.entity.do.jk_do.jk_workflow_do import JkWorkflow
from module_admin.entity.vo.jk_vo.jk_workflow_vo import JkWorkflowModel, JkWorkflowPageQueryModel
from utils.data_scope_util import build_branch_name_filter
from utils.page_util import PageUtil


class JkWorkflowDao:

    @classmethod
    async def get_jk_workflow_list(
        cls,
        db: AsyncSession,
        query_object: JkWorkflowPageQueryModel,
        is_page: bool = False,
        branch_name: Optional[str] = None,
    ):
        keyword = (query_object.keyword or '').strip()
        filters = []
        if keyword:
            like = f'%{keyword}%'
            filters.append(or_(
                JkWorkflow.work_order_no.like(like),
                JkWorkflow.business_type.like(like),
                JkWorkflow.submitter_info.like(like),
            ))

        if query_object.business_type:
            filters.append(JkWorkflow.business_type == query_object.business_type)
        if branch_name:
            # submitter_info 是流程发起人 JSON 快照，部门路径会沉淀在这里，按分公司关键字过滤可兜住历史流程数据。
            filters.append(build_branch_name_filter(JkWorkflow.submitter_info, branch_name))

        query = (
            select(JkWorkflow)
            .where(*filters)
            .order_by(JkWorkflow.id.desc())
        )
        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_jk_workflow_detail_by_id(cls, db: AsyncSession, id: int):
        jk_workflow_info = (await db.execute(select(JkWorkflow).where(JkWorkflow.id == id))).scalars().first()
        return jk_workflow_info

    @classmethod
    async def add_jk_workflow_dao(cls, db: AsyncSession, jk_workflow: JkWorkflowModel):
        payload = jk_workflow.model_dump(exclude_unset=True, exclude={'id', 'create_time', 'update_time'})
        db_jk_workflow = JkWorkflow(**payload)
        db.add(db_jk_workflow)
        await db.flush()
        return db_jk_workflow

    @classmethod
    async def edit_jk_workflow_dao(cls, db: AsyncSession, jk_workflow: dict):
        await db.execute(update(JkWorkflow).where(JkWorkflow.id == jk_workflow.get('id')).values(**jk_workflow))

    @classmethod
    async def delete_jk_workflow_dao(cls, db: AsyncSession, jk_workflow_ids: list):
        await db.execute(delete(JkWorkflow).where(JkWorkflow.id.in_(jk_workflow_ids)))
