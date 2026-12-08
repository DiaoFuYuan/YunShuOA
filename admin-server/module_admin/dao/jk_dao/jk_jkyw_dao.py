from typing import Optional

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.jk_do.jk_jkyw_do import JkJkyw
from module_admin.entity.vo.jk_vo.jk_jkyw_vo import JkJkywModel, JkJkywPageQueryModel
from utils.data_scope_util import build_branch_name_filter
from utils.page_util import PageUtil


class JkJkywDao:
    """
    集团业务数据库操作层
    """

    @classmethod
    def build_jk_jkyw_filters(cls, query_object: JkJkywPageQueryModel, branch_name: Optional[str] = None):
        keyword = (query_object.keyword or '').strip()
        filters = []
        if keyword:
            like = f'%{keyword}%'
            filters.append(or_(
                JkJkyw.user_district.like(like),
                JkJkyw.user_phonenumber.like(like),
                JkJkyw.user_code.like(like),
                JkJkyw.user_name.like(like),
                JkJkyw.group_code.like(like),
                JkJkyw.group_name.like(like),
                JkJkyw.group_level.like(like),
            ))
        if branch_name:
            # 集团业务表只保留了归属路径字符串，因此统一按二级归属分公司做模糊匹配。
            filters.append(build_branch_name_filter(JkJkyw.user_district, branch_name))
        return filters

    @classmethod
    def build_jk_jkyw_query(cls, query_object: JkJkywPageQueryModel, branch_name: Optional[str] = None):
        return (
            select(*JkJkyw.__table__.columns)
            .where(*cls.build_jk_jkyw_filters(query_object, branch_name=branch_name))
            .order_by(JkJkyw.id.asc())
        )

    @classmethod
    async def get_jk_jkyw_list(
        cls, db: AsyncSession, query_object: JkJkywPageQueryModel, is_page: bool = False, branch_name: Optional[str] = None
    ):
        query = cls.build_jk_jkyw_query(query_object, branch_name=branch_name)
        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_jk_jkyw_summary_source(
        cls, db: AsyncSession, query_object: JkJkywPageQueryModel, branch_name: Optional[str] = None
    ):
        query = select(JkJkyw.user_district, JkJkyw.total).where(
            *cls.build_jk_jkyw_filters(query_object, branch_name=branch_name)
        )
        return (await db.execute(query)).all()

    @classmethod
    async def get_jk_jkyw_company_summary_source(
        cls, db: AsyncSession, query_object: JkJkywPageQueryModel, branch_name: Optional[str] = None
    ):
        from sqlalchemy import func

        query = (
            select(
                JkJkyw.group_code,
                JkJkyw.group_name,
                JkJkyw.user_district,
                func.count(JkJkyw.id).label('record_count'),
                func.sum(JkJkyw.total).label('total_amount'),
            )
            .where(*cls.build_jk_jkyw_filters(query_object, branch_name=branch_name))
            .group_by(JkJkyw.group_code, JkJkyw.group_name, JkJkyw.user_district)
        )
        return (await db.execute(query)).all()

    @classmethod
    async def get_jk_jkyw_detail_by_id(cls, db: AsyncSession, id: int):
        jk_jkyw_info = (await db.execute(select(JkJkyw).where(JkJkyw.id == id))).scalars().first()
        return jk_jkyw_info

    @classmethod
    async def add_jk_jkyw_dao(cls, db: AsyncSession, jk_jkyw: JkJkywModel):
        payload = jk_jkyw.model_dump(exclude_unset=True, exclude={'id'})
        db_jk_jkyw = JkJkyw(**payload)
        db.add(db_jk_jkyw)
        await db.flush()
        return db_jk_jkyw

    @classmethod
    async def edit_jk_jkyw_dao(cls, db: AsyncSession, jk_jkyw: dict):
        await db.execute(update(JkJkyw).where(JkJkyw.id == jk_jkyw.get('id')).values(**jk_jkyw))
