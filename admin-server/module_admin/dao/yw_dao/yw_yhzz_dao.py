"""
隐患整治追踪（yw_yhzz）数据访问层
"""
from typing import Optional

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.yw_do.yw_yhzz_do import YwYhzz
from module_admin.entity.vo.yw_do.yw_yhzz_vo import YwYhzzModel, YwYhzzPageQueryModel
from utils.page_util import PageUtil


class YwYhzzDao:
    """隐患整治追踪数据库操作层"""

    EXPORT_FIELDS = [
        ("id", "ID"),
        ("submitter_name", "填报人姓名"),
        ("submitter_grid", "填报人所属网格"),
        ("submitter_contact", "填报人联系方式"),
        ("customer_name", "客户名称"),
        ("dedicated_line_id", "专线标识"),
        ("dedicated_line_category", "专线类别"),
        ("hazard_location", "隐患位置"),
        ("hazard_big_category", "隐患大类"),
        ("hazard_category_1", "隐患一类"),
        ("hazard_category_2", "隐患二类"),
        ("hazard_category_3", "隐患三类"),
        ("hazard_category_4", "隐患四类"),
        ("protection_level", "保障等级"),
        ("fault_frequency", "故障频次"),
        ("hazard_cause", "隐患问题原因"),
        ("hazard_assessment", "隐患评估"),
        ("proposed_solution", "拟定解决措施"),
        ("hazard_receiver", "隐患接单人"),
        ("hazard_receiver_contact", "隐患接单人联系方式"),
        ("is_resolved", "是否解决"),
        ("site_check_in", "现场打卡"),
        ("resolution_method", "解决方式"),
        ("resolution_time", "解决时间"),
        ("created_at", "创建时间"),
        ("updated_at", "更新时间"),
    ]

    @classmethod
    def build_yw_yhzz_filters(cls, query_object: YwYhzzPageQueryModel):
        keyword = (query_object.keyword or "").strip()
        filters = []
        if keyword:
            like = f"%{keyword}%"
            filters.append(
                or_(
                    YwYhzz.submitter_name.like(like),
                    YwYhzz.submitter_grid.like(like),
                    YwYhzz.customer_name.like(like),
                    YwYhzz.hazard_location.like(like),
                    YwYhzz.hazard_receiver.like(like),
                )
            )
        return filters

    @classmethod
    def build_yw_yhzz_query(cls, query_object: YwYhzzPageQueryModel):
        return (
            select(*YwYhzz.__table__.columns)
            .where(*cls.build_yw_yhzz_filters(query_object))
            .order_by(YwYhzz.id.desc())
        )

    @classmethod
    async def get_yw_yhzz_list(
        cls, db: AsyncSession, query_object: YwYhzzPageQueryModel, is_page: bool = False
    ):
        query = cls.build_yw_yhzz_query(query_object)
        return await PageUtil.paginate(db, query, query_object.page_num, query_object.page_size, is_page)

    @classmethod
    async def get_yw_yhzz_detail_by_id(cls, db: AsyncSession, row_id: int):
        result = await db.execute(select(YwYhzz).where(YwYhzz.id == row_id))
        return result.scalars().first()

    @classmethod
    async def add_yw_yhzz(cls, db: AsyncSession, data: YwYhzzModel):
        payload = data.model_dump(exclude_unset=True, exclude={"id", "created_at", "updated_at"})
        db_obj = YwYhzz(**payload)
        db.add(db_obj)
        await db.flush()
        return db_obj

    @classmethod
    async def edit_yw_yhzz(cls, db: AsyncSession, row_id: int, payload: dict):
        await db.execute(update(YwYhzz).where(YwYhzz.id == row_id).values(**payload))

    @classmethod
    async def delete_yw_yhzz(cls, db: AsyncSession, ids: list):
        await db.execute(delete(YwYhzz).where(YwYhzz.id.in_(ids)))
