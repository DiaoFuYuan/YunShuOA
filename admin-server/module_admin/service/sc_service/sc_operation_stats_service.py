"""
运营数据看板（场景化 / 非场景化）业务逻辑层
"""
from typing import Any, Dict, List

from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_operation_stats_dao import (
    ScOperationStatsDao,
    fill_date_gaps,
    resolve_range,
)
from module_admin.entity.vo.sc_vo.sc_operation_stats_vo import (
    ScOperationStatsQueryModel,
)


def _count(value: Any) -> int:
    if value is None:
        return 0
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


class ScOperationStatsService:
    """运营数据看板业务逻辑层"""

    @classmethod
    async def get_non_scenario_branch_services(
        cls, query_db: AsyncSession, query_object: ScOperationStatsQueryModel
    ) -> List[Dict[str, object]]:
        """非场景化：按归属路径汇总总上传量 / 成功量 / 失败量。"""
        begin_at, end_at = resolve_range(
            query_object.begin_time, query_object.end_time
        )
        return await ScOperationStatsDao.fetch_non_scenario_branch_rows(
            query_db, begin_at, end_at, query_object.district
        )

    @classmethod
    async def get_non_scenario_daily_services(
        cls, query_db: AsyncSession, query_object: ScOperationStatsQueryModel
    ) -> List[Dict[str, object]]:
        """非场景化：按天返回上传量 / 成功量 / 失败量折线数据。"""
        begin_at, end_at = resolve_range(
            query_object.begin_time, query_object.end_time
        )
        rows = await ScOperationStatsDao.fetch_non_scenario_daily_rows(
            query_db, begin_at, end_at, query_object.district
        )
        # 触客蓄水与弃降分别补零，避免两类工单共用一条时间轴时出现断点
        grouped: Dict[str, List[Dict[str, object]]] = {}
        for row in rows:
            grouped.setdefault(str(row.get("order_type") or ""), []).append(row)
        filled: List[Dict[str, object]] = []
        for order_type in sorted(grouped.keys()):
            filled.extend(fill_date_gaps(grouped[order_type]))
        return filled

    @classmethod
    async def get_scenario_daily_services(
        cls, query_db: AsyncSession, query_object: ScOperationStatsQueryModel
    ) -> List[Dict[str, object]]:
        """场景化：按天返回派单 / 打卡 / 蓄水 / 弃降 / 办结折线数据。"""
        begin_at, end_at = resolve_range(
            query_object.begin_time, query_object.end_time
        )
        rows = await ScOperationStatsDao.fetch_scenario_daily_rows(
            query_db, begin_at, end_at, query_object.district
        )
        return fill_date_gaps(rows)
