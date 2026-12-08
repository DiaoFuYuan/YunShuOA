"""
运营数据看板（场景化 / 非场景化）API 路由

- 场景化口径：基于 sc_wifi_data 关联的派单 / 打卡 / 蓄水 / 弃降 / 办结指标。
- 非场景化口径：`wifi_data_id` 为空的上传记录，只统计总上传 / 成功 / 失败 / 待审批。

鉴权复用 `system:sc_datasummary_yw:list`
（与运营数据汇总接口同款 CheckPermOrRoleAuth，无需新增菜单登记）。
"""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from module_admin.aspect.interface_auth import CheckPermOrRoleAuth
from module_admin.entity.vo.sc_vo.sc_operation_stats_vo import (
    ScOperationStatsQueryModel,
)
from module_admin.service.sc_service.sc_operation_stats_service import (
    ScOperationStatsService,
)
from module_admin.service.sys_service.login_service import LoginService
from utils.response_util import ResponseUtil

scOperationStatsController = APIRouter(
    prefix="/system/sc_operation_stats",
    dependencies=[Depends(LoginService.get_current_user)],
)

@scOperationStatsController.get("/non_scenario_branch", dependencies=[Depends(CheckPermOrRoleAuth("system:sc_datasummary_yw:list"))])
async def get_non_scenario_branch(
    request: Request,
    query: ScOperationStatsQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """非场景化：按区县 / 服务中心归属路径汇总上传与审核结果"""
    rows = await ScOperationStatsService.get_non_scenario_branch_services(
        query_db, query
    )
    return ResponseUtil.success(data=rows)


@scOperationStatsController.get("/non_scenario_daily", dependencies=[Depends(CheckPermOrRoleAuth("system:sc_datasummary_yw:list"))])
async def get_non_scenario_daily(
    request: Request,
    query: ScOperationStatsQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """非场景化：按天返回上传 / 成功 / 失败折线数据"""
    rows = await ScOperationStatsService.get_non_scenario_daily_services(
        query_db, query
    )
    return ResponseUtil.success(data=rows)


@scOperationStatsController.get("/scenario_daily", dependencies=[Depends(CheckPermOrRoleAuth("system:sc_datasummary_yw:list"))])
async def get_scenario_daily(
    request: Request,
    query: ScOperationStatsQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """场景化：按天返回派单 / 打卡 / 蓄水 / 弃降 / 办结折线数据"""
    rows = await ScOperationStatsService.get_scenario_daily_services(query_db, query)
    return ResponseUtil.success(data=rows)
