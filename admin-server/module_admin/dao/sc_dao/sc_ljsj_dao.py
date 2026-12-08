"""
蓝军收集（sc_ljsj）数据访问层

列表查询只查主表并按 submitted_at DESC 排序；附件数量由公共 DAO 单独聚合，
避免 JOIN 导致的分页口径问题。COUNT 查询独立构建，不带 ORDER BY。
"""
from typing import List, Optional

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_collection_dao import ScCollectionDao, parse_time_bound
from module_admin.entity.do.sc_do.sc_ljsj_do import ScLjsj
from module_admin.entity.vo.sc_vo.sc_ljsj_vo import ScLjsjModel, ScLjsjPageQueryModel
from utils.page_util import PageUtil


class ScLjsjDao:
    """蓝军收集数据库操作层"""

    @classmethod
    def _build_where(cls, query_object: ScLjsjPageQueryModel) -> List:
        """构建列表查询的 WHERE 条件（只涉及 sc_ljsj 字段）"""
        where_clauses = [ScLjsj.deleted_at.is_(None)]

        keyword = (query_object.keyword or '').strip()
        if keyword:
            like = f'%{keyword}%'
            where_clauses.append(
                or_(
                    ScLjsj.info_name.like(like),
                    ScLjsj.info_brief.like(like),
                    ScLjsj.receipt_no.like(like),
                    ScLjsj.created_by_name.like(like),
                    ScLjsj.created_by_phone.like(like),
                )
            )
        status = (query_object.status or '').strip()
        if status:
            where_clauses.append(ScLjsj.status == status)
        info_type = (query_object.info_type or '').strip()
        if info_type:
            where_clauses.append(ScLjsj.info_type == info_type)
        if query_object.created_by is not None:
            where_clauses.append(ScLjsj.created_by == query_object.created_by)
        begin_at = parse_time_bound(query_object.begin_time)
        if begin_at is not None:
            where_clauses.append(ScLjsj.submitted_at >= begin_at)
        end_at = parse_time_bound(query_object.end_time, is_end=True)
        if end_at is not None:
            where_clauses.append(ScLjsj.submitted_at <= end_at)
        return where_clauses

    @classmethod
    async def get_sc_ljsj_list(
        cls,
        db: AsyncSession,
        query_object: ScLjsjPageQueryModel,
        is_page: bool = False,
        timer: Optional[object] = None,
    ):
        """分页查询蓝军收集记录（不含附件字段）"""
        where_clauses = cls._build_where(query_object)

        query = select(
            ScLjsj.id,
            ScLjsj.receipt_no,
            ScLjsj.info_type,
            ScLjsj.info_name,
            ScLjsj.info_brief,
            ScLjsj.status,
            ScLjsj.created_by,
            ScLjsj.created_by_name,
            ScLjsj.created_by_phone,
            ScLjsj.branch_name,
            ScLjsj.submitted_at,
            ScLjsj.reviewed_by,
            ScLjsj.reviewed_by_name,
            ScLjsj.reviewed_at,
            ScLjsj.review_remark,
            ScLjsj.attachment_paths,
            ScLjsj.created_at,
            ScLjsj.updated_at,
        ).where(*where_clauses)
        query = query.order_by(ScLjsj.submitted_at.desc(), ScLjsj.id.desc())

        count_query = select(func.count(ScLjsj.id)).where(*where_clauses)

        if timer:
            timer.mark('count_query_built')

        return await PageUtil.paginate(
            db, query, query_object.page_num, query_object.page_size, is_page,
            count_query=count_query,
            timer=timer,
        )

    @classmethod
    async def get_sc_ljsj_export_list(cls, db: AsyncSession, query_object: ScLjsjPageQueryModel):
        """导出用全量查询（不分页，上限由调用方控制）"""
        where_clauses = cls._build_where(query_object)
        query = (
            select(ScLjsj)
            .where(*where_clauses)
            .order_by(ScLjsj.submitted_at.desc(), ScLjsj.id.desc())
        )
        result = await db.execute(query)
        return result.scalars().all()

    @classmethod
    async def get_sc_ljsj_detail_by_id(cls, db: AsyncSession, row_id: int):
        """根据ID获取单条记录（排除已软删除）"""
        result = await db.execute(
            select(ScLjsj).where(ScLjsj.id == row_id, ScLjsj.deleted_at.is_(None))
        )
        return result.scalars().first()

    @classmethod
    async def get_sc_ljsj_by_ids(cls, db: AsyncSession, ids: List[int]):
        """根据ID列表批量查询（删除前的存在性校验）"""
        if not ids:
            return []
        result = await db.execute(
            select(ScLjsj).where(ScLjsj.id.in_(ids), ScLjsj.deleted_at.is_(None))
        )
        return result.scalars().all()

    @classmethod
    async def add_sc_ljsj(cls, db: AsyncSession, data: ScLjsjModel):
        """新增蓝军收集记录"""
        payload = data.model_dump(
            exclude_unset=True,
            exclude={'id', 'attachment_count', 'attachments', 'created_at', 'updated_at', 'deleted_at'},
        )
        payload = {k: v for k, v in payload.items() if not k.startswith('attachment')}
        db_obj = ScLjsj(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def edit_sc_ljsj(cls, db: AsyncSession, row_id: int, payload: dict):
        """更新蓝军收集记录（部分字段）"""
        if not payload:
            return
        await db.execute(update(ScLjsj).where(ScLjsj.id == row_id).values(**payload))

    @classmethod
    async def delete_sc_ljsj(cls, db: AsyncSession, ids: List[int]) -> tuple:
        """物理删除蓝军收集记录并回收其绑定附件。

        返回 ``(删除条数, 待物理删除的 storage_key 列表)``；附件状态与绑定关系
        在同一事务内变更，物理文件由 service 在 commit 之后删除。
        工单编号由 ``sc_collection_receipt_seq`` 独立计数，删除记录不会导致编号复用。
        """
        if not ids:
            return 0, []
        # 仅处理仍存在的记录，避免重复删除时误伤已回收附件
        active_rows = await db.execute(select(ScLjsj.id).where(ScLjsj.id.in_(ids)))
        active_ids = [row[0] for row in active_rows.all()]
        if not active_ids:
            return 0, []

        storage_keys = await ScCollectionDao.detach_record_files(
            db, 'ljsj', active_ids
        )
        result = await db.execute(delete(ScLjsj).where(ScLjsj.id.in_(active_ids)))
        return result.rowcount or 0, storage_keys
