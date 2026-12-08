"""
运营数据汇总（sc_datasummary_yw）API 路由

物化表只读查询接口，数据由后台任务每 30 秒按脏标记重算。
鉴权采用 CheckPermOrRoleAuth（Dashboard 监控接口同款）：
拥有 system:sc_datasummary_yw:list 权限，或属于市场类角色
（market_admin/market_specialty_admin/customer_admin/cloud_network_admin）即可访问，
无需预先登记菜单。
"""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from module_admin.aspect.interface_auth import CheckPermOrRoleAuth
from module_admin.entity.vo.sc_vo.sc_datasummary_yw_vo import ScDatasummaryYwPageQueryModel
from module_admin.service.sys_service.login_service import LoginService
from module_admin.service.sc_service.sc_datasummary_yw_service import ScDatasummaryYwService
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

scDatasummaryYwController = APIRouter(
    prefix="/system/sc_datasummary_yw", dependencies=[Depends(LoginService.get_current_user)]
)


@scDatasummaryYwController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_datasummary_yw:list"))],
)
async def get_sc_datasummary_yw_list(
    request: Request,
    sc_datasummary_yw_page_query: ScDatasummaryYwPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """分页查询运营数据汇总列表（含5区县与全市汇总行）"""
    result = await ScDatasummaryYwService.get_sc_datasummary_yw_list_services(
        query_db, sc_datasummary_yw_page_query, is_page=True
    )
    return ResponseUtil.success(model_content=result)
