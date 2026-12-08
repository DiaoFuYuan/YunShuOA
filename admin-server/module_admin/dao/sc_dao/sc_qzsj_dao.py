"""
取证收集（sc_qzsj）数据访问层

列表查询只查主表并按 collected_at DESC 排序；附件数量由公共 DAO 单独聚合。
COUNT 查询独立构建，不带 ORDER BY。
"""
from typing import List, Optional

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_collection_dao import ScCollectionDao, parse_time_bound
from module_admin.entity.do.sc_do.sc_qzsj_do import ScQzsj
from module_admin.entity.vo.sc_vo.sc_qzsj_vo import ScQzsjModel, ScQzsjPageQueryModel
from utils.page_util import PageUtil


class ScQzsjDao:
    """取证收集数据库操作层"""

    @classmethod
    def _build_where(cls, query_object: ScQzsjPageQueryModel) -> List:
        """构建列表查询的 WHERE 条件（只涉及 sc_qzsj 字段）"""
        where_clauses = [ScQzsj.deleted_at.is_(None)]

        keyword = (query_object.keyword or '').strip()
        if keyword:
            like = f'%{keyword}%'
            where_clauses.append(
                or_(
                    ScQzsj.receipt_no.like(like),
                    ScQzsj.location.like(like),
                    ScQzsj.category.like(like),
                    ScQzsj.appeal_number.like(like),
                    ScQzsj.report_problem.like(like),
                    ScQzsj.evidence_point.like(like),
                    ScQzsj.created_by_name.like(like),
                    ScQzsj.created_by_phone.like(like),
                )
            )
        status = (query_object.status or '').strip()
        if status:
            where_clauses.append(ScQzsj.status == status)
        qzsj_type = (query_object.type or '').strip()
        if qzsj_type:
            where_clauses.append(ScQzsj.type == qzsj_type)
        if query_object.created_by is not None:
            where_clauses.append(ScQzsj.created_by == query_object.created_by)
        begin_at = parse_time_bound(query_object.begin_time)
        if begin_at is not None:
            where_clauses.append(ScQzsj.collected_at >= begin_at)
        end_at = parse_time_bound(query_object.end_time, is_end=True)
        if end_at is not None:
            where_clauses.append(ScQzsj.collected_at <= end_at)
        return where_clauses

    @classmethod
    async def get_sc_qzsj_list(
        cls,
        db: AsyncSession,
        query_object: ScQzsjPageQueryModel,
        is_page: bool = False,
        timer: Optional[object] = None,
    ):
        """分页查询取证收集记录（不含附件字段）"""
        where_clauses = cls._build_where(query_object)

        query = select(
            ScQzsj.id,
            ScQzsj.receipt_no,
            ScQzsj.type,
            ScQzsj.collected_at,
            ScQzsj.category,
            ScQzsj.location,
            ScQzsj.feedback,
            ScQzsj.reported_from,
            ScQzsj.report_type,
            ScQzsj.appeal_number,
            ScQzsj.report_problem,
            ScQzsj.evidence_point,
            ScQzsj.related_clause,
            ScQzsj.status,
            ScQzsj.created_by,
            ScQzsj.created_by_name,
            ScQzsj.created_by_phone,
            ScQzsj.branch_name,
            ScQzsj.submitted_at,
            ScQzsj.reviewed_by,
            ScQzsj.reviewed_by_name,
            ScQzsj.reviewed_at,
            ScQzsj.review_remark,
            ScQzsj.attachment_paths,
            ScQzsj.created_at,
            ScQzsj.updated_at,
        ).where(*where_clauses)
        query = query.order_by(ScQzsj.collected_at.desc(), ScQzsj.id.desc())

        count_query = select(func.count(ScQzsj.id)).where(*where_clauses)

        if timer:
            timer.mark('count_query_built')

        return await PageUtil.paginate(
            db, query, query_object.page_num, query_object.page_size, is_page,
            count_query=count_query,
            timer=timer,
        )

    @classmethod
    async def get_sc_qzsj_export_list(cls, db: AsyncSession, query_object: ScQzsjPageQueryModel):
        """导出用全量查询（不分页）"""
        where_clauses = cls._build_where(query_object)
        query = (
            select(ScQzsj)
            .where(*where_clauses)
            .order_by(ScQzsj.collected_at.desc(), ScQzsj.id.desc())
        )
        result = await db.execute(query)
        return result.scalars().all()

    @classmethod
    async def get_sc_qzsj_detail_by_id(cls, db: AsyncSession, row_id: int):
        """根据ID获取单条记录（排除已软删除）"""
        result = await db.execute(
            select(ScQzsj).where(ScQzsj.id == row_id, ScQzsj.deleted_at.is_(None))
        )
        return result.scalars().first()

    @classmethod
    async def get_sc_qzsj_by_ids(cls, db: AsyncSession, ids: List[int]):
        """根据ID列表批量查询（删除前的存在性校验）"""
        if not ids:
            return []
        result = await db.execute(
            select(ScQzsj).where(ScQzsj.id.in_(ids), ScQzsj.deleted_at.is_(None))
        )
        return result.scalars().all()

    @classmethod
    async def add_sc_qzsj(cls, db: AsyncSession, data: ScQzsjModel):
        """新增取证收集记录"""
        payload = data.model_dump(
            exclude_unset=True,
            exclude={
                'id', 'type_label', 'attachment_count', 'attachments',
                'created_at', 'updated_at', 'deleted_at',
            },
        )
        payload = {k: v for k, v in payload.items() if not k.startswith('attachment')}
        db_obj = ScQzsj(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def edit_sc_qzsj(cls, db: AsyncSession, row_id: int, payload: dict):
        """更新取证收集记录（部分字段）"""
        if not payload:
            return
        await db.execute(update(ScQzsj).where(ScQzsj.id == row_id).values(**payload))

    @classmethod
    async def delete_sc_qzsj(cls, db: AsyncSession, ids: List[int]) -> tuple:
        """物理删除取证收集记录并回收其绑定附件。

        返回 ``(删除条数, 待物理删除的 storage_key 列表)``；附件状态与绑定关系
        在同一事务内变更，物理文件由 service 在 commit 之后删除。
        工单编号由 ``sc_collection_receipt_seq`` 独立计数，删除记录不会导致编号复用。
        """
        if not ids:
            return 0, []
        # 仅处理仍存在的记录，避免重复删除时误伤已回收附件
        active_rows = await db.execute(select(ScQzsj.id).where(ScQzsj.id.in_(ids)))
        active_ids = [row[0] for row in active_rows.all()]
        if not active_ids:
            return 0, []

        storage_keys = await ScCollectionDao.detach_record_files(
            db, 'qzsj', active_ids
        )
        result = await db.execute(delete(ScQzsj).where(ScQzsj.id.in_(active_ids)))
        return result.rowcount or 0, storage_keys
