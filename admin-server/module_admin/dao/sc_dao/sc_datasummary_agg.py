"""
运营数据汇总按日期区间即时聚合。

物化表（sc_datasummary_yw 系列）保存的是全量累计值，无法直接按日期筛选。
当 /list 查询带 begin_time/end_time 时，改为从源表即时聚合：
- 派单量 / A类 / B类 / 质差：sc_wifi_tasklist.created_at
- 已打卡量：sc_task_progress_visit.visit_time
  （老记录没有触客时间时，退回任务创建时间，与接口返回 visit_time=null 的口径一致）
- 蓄水量 / 弃降量 / 现场办结量：sc_ckxs / sc_qjgl / sc_xcbj.create_time

聚合口径与 module_task/datasummary_recalc_job.py 保持完全一致；
日期区间为空时仍走物化表（快路径），不走本模块。

Dash 异步引擎默认库是 sys_AppData，业务表 SQL 必须带 biz_CoreData 库名前缀。
"""
from datetime import datetime
from typing import Dict, Optional, Tuple

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_collection_dao import parse_time_bound
from utils.page_util import PageResponseModel

# 未指定开始/结束时间时使用的哨兵值（MySQL DATETIME 允许范围）
FULL_RANGE_BEGIN = datetime(1970, 1, 1)
FULL_RANGE_END = datetime(9999, 12, 31, 23, 59, 59)

# 固定区县展示顺序（'全市' 由 ROLLUP 生成，排最后）
DISTRICT_ORDER_SQL = "'射洪县', '安居区', '大英县', '船山区', '蓬溪县'"

_DIMENSIONS = {
    "district": {
        "base_cols": ("district",),
        "group_cols": ("w.district",),
        "rollup": True,
    },
    "service": {
        "base_cols": ("district", "service_center"),
        "group_cols": ("w.district", "w.service_center"),
        "rollup": False,
    },
    "village": {
        "base_cols": ("district", "service_center", "village_id"),
        "group_cols": ("w.district", "w.service_center", "w.village_id"),
        "rollup": False,
    },
}


def resolve_date_range(query_object) -> Optional[Tuple[datetime, datetime]]:
    """解析查询对象的 begin_time/end_time。

    两者都为空（或格式非法）返回 None，表示继续使用物化表；
    只填一端时，另一端用哨兵值补齐。
    """
    begin_raw = getattr(query_object, "begin_time", None)
    end_raw = getattr(query_object, "end_time", None)
    begin_at = parse_time_bound(begin_raw)
    end_at = parse_time_bound(end_raw, is_end=True)
    if begin_at is None and end_at is None:
        return None
    return begin_at or FULL_RANGE_BEGIN, end_at or FULL_RANGE_END


def build_aggregate_sql(
    dimension: str,
    *,
    begin_at: datetime,
    end_at: datetime,
    keyword: Optional[str] = None,
    district: Optional[str] = None,
    service_center: Optional[str] = None,
) -> Tuple[str, Dict[str, object], str]:
    """构建即时聚合 SQL。

    :return: (聚合 SQL, 绑定参数, 外层排序子句)
    聚合 SQL 本身不带 ORDER BY，便于包装成子查询做 COUNT / LIMIT。
    """
    config = _DIMENSIONS[dimension]
    base_cols = config["base_cols"]
    group_cols = config["group_cols"]
    group_sql = ", ".join(group_cols)

    def join_on(alias: str) -> str:
        return " AND ".join(
            f"{alias}.{col.rsplit('.', 1)[-1]} = d.{col.rsplit('.', 1)[-1]}"
            for col in group_cols
        )

    params: Dict[str, object] = {"begin_at": begin_at, "end_at": end_at}
    where = []
    if district:
        where.append("district = :district")
        params["district"] = district
    if service_center:
        where.append("service_center = :service_center")
        params["service_center"] = service_center
    if keyword:
        like_columns = " OR ".join(f"{col} LIKE :keyword" for col in base_cols)
        where.append(f"({like_columns})")
        params["keyword"] = f"%{keyword}%"
    where_sql = f" WHERE {' AND '.join(where)}" if where else ""

    base_sql = (
        f"SELECT DISTINCT {', '.join(base_cols)} "
        f"FROM biz_CoreData.sc_wifi_data{where_sql}"
    )

    dispatch_sql = f"""
    LEFT JOIN (
      SELECT
        {group_sql},
        COUNT(*) AS dispatch_count,
        SUM(w.wifi_operator = '电信') AS dispatch_a_count,
        SUM(w.wifi_operator = '电信' AND w.grid_id LIKE '%C端差%')
          AS dispatch_a_poor_count,
        SUM(w.wifi_operator = '联通') AS dispatch_b_count,
        SUM(w.wifi_operator = '联通' AND w.grid_id LIKE '%C端差%')
          AS dispatch_b_poor_count
      FROM (
        SELECT DISTINCT j.id AS wifi_data_id, j.lat, j.lng
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(t.point_coords, '$[*]'
                        COLUMNS (id BIGINT PATH '$.id',
                                 lat DOUBLE PATH '$.lat',
                                 lng DOUBLE PATH '$.lng')) j
        WHERE t.created_at >= :begin_at AND t.created_at <= :end_at
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
        AND (p.lat IS NULL OR p.lng IS NULL
             OR (ABS(w.latitude - p.lat) <= 0.0015
                 AND ABS(w.longitude - p.lng) <= 0.0015))
      GROUP BY {group_sql}
    ) dd ON {join_on('dd')}
    """

    checkin_sql = f"""
    LEFT JOIN (
      SELECT {group_sql}, COUNT(*) AS checkin_count
      FROM (
        SELECT DISTINCT CAST(jk.pid AS UNSIGNED) AS wifi_data_id
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(JSON_KEYS(t.task_progress_detail), '$[*]'
                        COLUMNS (pid VARCHAR(50) PATH '$')) jk
        LEFT JOIN biz_CoreData.sc_task_progress_visit v
          ON v.task_id = t.id
         AND CAST(v.point_id AS UNSIGNED) = CAST(jk.pid AS UNSIGNED)
        WHERE t.task_progress_detail IS NOT NULL
          AND (
            (v.visit_time IS NOT NULL
             AND v.visit_time >= :begin_at AND v.visit_time <= :end_at)
            OR (v.id IS NULL
                AND t.created_at >= :begin_at AND t.created_at <= :end_at)
          )
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY {group_sql}
    ) c ON {join_on('c')}
    """

    def table_metric(alias: str, table: str, column: str) -> str:
        return f"""
    LEFT JOIN (
      SELECT {group_sql}, COUNT(*) AS {column}
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.{table}
        WHERE wifi_data_id IS NOT NULL
          AND create_time >= :begin_at AND create_time <= :end_at
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY {group_sql}
    ) {alias} ON {join_on(alias)}
    """

    if config["rollup"]:
        dimension_select = "COALESCE(d.district, '全市') AS district"
        group_by = "d.district WITH ROLLUP"
    else:
        dimension_select = ", ".join(
            f"d.{col} AS {col}" for col in base_cols
        )
        group_by = ", ".join(f"d.{col}" for col in base_cols)

    select_cols = ", ".join(
        [
            dimension_select,
            "COALESCE(SUM(dd.dispatch_count), 0) AS dispatch_count",
            "COALESCE(SUM(dd.dispatch_a_count), 0) AS dispatch_a_count",
            "COALESCE(SUM(dd.dispatch_a_poor_count), 0) AS dispatch_a_poor_count",
            "COALESCE(SUM(dd.dispatch_b_count), 0) AS dispatch_b_count",
            "COALESCE(SUM(dd.dispatch_b_poor_count), 0) AS dispatch_b_poor_count",
            "COALESCE(SUM(c.checkin_count), 0) AS checkin_count",
            "COALESCE(SUM(s.storage_count), 0) AS storage_count",
            "COALESCE(SUM(a.abandon_count), 0) AS abandon_count",
            "COALESCE(SUM(o.onsite_done_count), 0) AS onsite_done_count",
            "NULL AS id",
            "NULL AS created_at",
            "NULL AS updated_at",
        ]
    )

    agg_sql = f"""
    SELECT {select_cols}
    FROM ({base_sql}) d
    {dispatch_sql}
    {checkin_sql}
    {table_metric('s', 'sc_ckxs', 'storage_count')}
    {table_metric('a', 'sc_qjgl', 'abandon_count')}
    {table_metric('o', 'sc_xcbj', 'onsite_done_count')}
    GROUP BY {group_by}
    """

    if dimension == "district":
        order_sql = (
            "ORDER BY (t.district = '全市'), "
            f"FIELD(t.district, {DISTRICT_ORDER_SQL})"
        )
    elif dimension == "service":
        order_sql = (
            f"ORDER BY FIELD(t.district, {DISTRICT_ORDER_SQL}), t.service_center"
        )
    else:
        order_sql = (
            f"ORDER BY FIELD(t.district, {DISTRICT_ORDER_SQL}), "
            "t.service_center, t.village_id"
        )

    return agg_sql, params, order_sql


async def paginate_aggregate(
    db: AsyncSession,
    agg_sql: str,
    params: Dict[str, object],
    order_sql: str,
    page_num: int,
    page_size: int,
) -> PageResponseModel:
    """对聚合 SQL 做 COUNT + LIMIT/OFFSET 分页。"""
    count_sql = f"SELECT COUNT(*) FROM ({agg_sql}) AS t"
    total = int((await db.execute(text(count_sql), params)).scalar() or 0)

    offset = max(0, (page_num - 1) * page_size)
    rows_sql = (
        f"SELECT * FROM ({agg_sql}) AS t {order_sql} "
        "LIMIT :limit OFFSET :offset"
    )
    result = await db.execute(
        text(rows_sql), {**params, "limit": page_size, "offset": offset}
    )
    rows = []
    for index, row in enumerate(result.mappings().all()):
        item = dict(row)
        # 即时聚合没有物化表主键，按当前页序号补一个稳定 key 供前端渲染。
        item["id"] = offset + index + 1
        rows.append(item)

    return PageResponseModel(
        rows=rows,
        page_num=page_num,
        page_size=page_size,
        total=total,
        has_next=(offset + len(rows)) < total,
    )


async def fetch_all_aggregate(
    db: AsyncSession,
    agg_sql: str,
    params: Dict[str, object],
    order_sql: str,
) -> list:
    """不分页时返回全部聚合行。"""
    result = await db.execute(
        text(f"SELECT * FROM ({agg_sql}) AS t {order_sql}"), params
    )
    rows = []
    for index, row in enumerate(result.mappings().all()):
        item = dict(row)
        item["id"] = index + 1
        rows.append(item)
    return rows
