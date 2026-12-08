from typing import Optional

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.jk_do.jk_zxng_do import JkZxng
from module_admin.entity.vo.jk_vo.jk_zxng_vo import JkZxngPageQueryModel
from utils.data_scope_util import build_branch_name_filter
from utils.page_util import PageUtil


class JkZxngDao:
    """
    专线纳管数据库操作层
    """

    @classmethod
    def build_jk_zxng_filters(cls, query_object: JkZxngPageQueryModel, branch_name: Optional[str] = None):
        keyword = (query_object.keyword or '').strip()
        filters = []
        if keyword:
            like = f'%{keyword}%'
            filters.append(or_(
                JkZxng.district.like(like),
                JkZxng.customer_manager.like(like),
                JkZxng.account_person_name.like(like),
                JkZxng.group_code.like(like),
                JkZxng.group_name.like(like),
                JkZxng.line_number.like(like),
                JkZxng.tariff_name.like(like),
            ))
        if branch_name:
            filters.append(build_branch_name_filter(JkZxng.district, branch_name))
        return filters

    @classmethod
    def build_jk_zxng_query(cls, query_object: JkZxngPageQueryModel, branch_name: Optional[str] = None):
        return (
            select(*JkZxng.__table__.columns)
            .where(*cls.build_jk_zxng_filters(query_object, branch_name=branch_name))
            .order_by(JkZxng.id.asc())
        )

    @classmethod
    async def get_jk_zxng_list(
        cls, db: AsyncSession, query_object: JkZxngPageQueryModel, is_page: bool = False, branch_name: Optional[str] = None
    ):
        query = cls.build_jk_zxng_query(query_object, branch_name=branch_name)
        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_jk_zxng_detail_by_id(cls, db: AsyncSession, id: int):
        jk_zxng_info = (await db.execute(select(JkZxng).where(JkZxng.id == id))).scalars().first()
        return jk_zxng_info

    @classmethod
    async def edit_jk_zxng_dao(cls, db: AsyncSession, jk_zxng: dict):
        """编辑专线纳管记录（部分更新：仅更新传入字段）"""
        await db.execute(update(JkZxng).where(JkZxng.id == jk_zxng.get('id')).values(**jk_zxng))

    @classmethod
    def build_jk_zxng_export_query(cls, branch_name: Optional[str] = None):
        """构建全量导出查询（不分页，用于 CSV 流式下载）"""
        return (
            select(*JkZxng.__table__.columns)
            .where(*cls.build_jk_zxng_filters(JkZxngPageQueryModel(), branch_name=branch_name))
            .order_by(JkZxng.id.asc())
        )
