"""
运营数据汇总-服务中心维度（sc_service_village_datasummary_yw）数据访问层
"""
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sc_do.sc_service_village_datasummary_yw_do import ScServiceVillageDatasummaryYw
from module_admin.dao.sc_dao.sc_datasummary_agg import (
    build_aggregate_sql,
    fetch_all_aggregate,
    paginate_aggregate,
    resolve_date_range,
)
from module_admin.entity.vo.sc_vo.sc_service_village_datasummary_yw_vo import ScServiceVillageDatasummaryYwPageQueryModel
from utils.page_util import PageUtil

# 固定区县展示顺序
DISTRICT_ORDER = ('射洪县', '安居区', '大英县', '船山区', '蓬溪县')


class ScServiceVillageDatasummaryYwDao:
    """运营数据汇总（服务中心维度）数据访问层"""

    @classmethod
    async def get_sc_service_village_datasummary_yw_list(
        cls,
        db: AsyncSession,
        query_object: ScServiceVillageDatasummaryYwPageQueryModel,
        is_page: bool = False,
    ):
        """查询运营数据汇总列表（物化表只读，按区县→服务中心→自然村ID排序）"""
        date_range = resolve_date_range(query_object)
        if date_range is not None:
            return await cls._get_date_range_list(
                db, query_object, date_range, is_page
            )
        where = []
        if query_object.keyword:
            like_pattern = f"%{query_object.keyword}%"
            where.append(or_(
                ScServiceVillageDatasummaryYw.district.like(like_pattern),
                ScServiceVillageDatasummaryYw.service_center.like(like_pattern),
                ScServiceVillageDatasummaryYw.village_id.like(like_pattern),
            ))
        if query_object.district:
            where.append(ScServiceVillageDatasummaryYw.district == query_object.district)
        if query_object.service_center:
            where.append(ScServiceVillageDatasummaryYw.service_center == query_object.service_center)

        order_expr = [
            func.field(ScServiceVillageDatasummaryYw.district, *DISTRICT_ORDER),
            ScServiceVillageDatasummaryYw.service_center,
            ScServiceVillageDatasummaryYw.village_id,
            ScServiceVillageDatasummaryYw.id,
        ]
        query = select(ScServiceVillageDatasummaryYw)
        if where:
            query = query.where(*where)
        query = query.order_by(*order_expr)

        count_query = select(func.count(ScServiceVillageDatasummaryYw.id))
        if where:
            count_query = count_query.where(*where)

        return await PageUtil.paginate(
            db, query, query_object.page_num, query_object.page_size, is_page, count_query=count_query
        )

    @classmethod
    async def _get_date_range_list(
        cls, db: AsyncSession, query_object, date_range, is_page: bool = False
    ):
        """按日期区间从源表即时聚合（不读物化表）。"""
        begin_at, end_at = date_range
        agg_sql, params, order_sql = build_aggregate_sql(
            "village",
            begin_at=begin_at,
            end_at=end_at,
            keyword=query_object.keyword,
            district=query_object.district,
            service_center=query_object.service_center,
        )
        if not is_page:
            return await fetch_all_aggregate(db, agg_sql, params, order_sql)
        return await paginate_aggregate(
            db,
            agg_sql,
            params,
            order_sql,
            query_object.page_num,
            query_object.page_size,
        )
