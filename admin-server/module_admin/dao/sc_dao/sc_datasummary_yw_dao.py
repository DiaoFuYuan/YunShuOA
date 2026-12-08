"""
运营数据汇总（sc_datasummary_yw）数据访问层
"""
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sc_do.sc_datasummary_yw_do import ScDatasummaryYw
from module_admin.dao.sc_dao.sc_datasummary_agg import (
    build_aggregate_sql,
    fetch_all_aggregate,
    paginate_aggregate,
    resolve_date_range,
)
from module_admin.entity.vo.sc_vo.sc_datasummary_yw_vo import ScDatasummaryYwPageQueryModel
from utils.page_util import PageUtil

# 固定区县展示顺序（'全市' 汇总行放最后）
DISTRICT_ORDER = ('射洪县', '安居区', '大英县', '船山区', '蓬溪县', '全市')


class ScDatasummaryYwDao:
    """运营数据汇总数据访问层"""

    @classmethod
    async def get_sc_datasummary_yw_list(
        cls,
        db: AsyncSession,
        query_object: ScDatasummaryYwPageQueryModel,
        is_page: bool = False,
    ):
        """查询运营数据汇总列表（物化表只读，按区县固定顺序）"""
        date_range = resolve_date_range(query_object)
        if date_range is not None:
            return await cls._get_date_range_list(
                db, query_object, date_range, is_page
            )
        keyword = query_object.keyword
        where = []
        if keyword:
            like_pattern = f"%{keyword}%"
            where.append(
                or_(
                    ScDatasummaryYw.district.like(like_pattern),
                )
            )

        # 区县固定顺序：FIELD 函数（MySQL），'全市' 恒排最后
        order_expr = [
            func.field(ScDatasummaryYw.district, *DISTRICT_ORDER),
            ScDatasummaryYw.id,
        ]
        query = select(ScDatasummaryYw)
        if where:
            query = query.where(*where)
        query = query.order_by(*order_expr)

        count_query = select(func.count(ScDatasummaryYw.id))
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
            "district",
            begin_at=begin_at,
            end_at=end_at,
            keyword=query_object.keyword,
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
