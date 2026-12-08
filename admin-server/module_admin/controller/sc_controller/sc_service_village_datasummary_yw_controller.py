"""
运营数据汇总-服务中心维度（sc_service_village_datasummary_yw）API 路由

物化表只读查询接口，数据由后台任务每 30 秒按脏标记重算。
鉴权与 sc_datasummary_yw 一致：CheckPermOrRoleAuth，
市场类角色（market_admin/market_specialty_admin/customer_admin/cloud_network_admin）即可访问。
"""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from module_admin.aspect.interface_auth import CheckPermOrRoleAuth
from module_admin.entity.vo.sc_vo.sc_service_village_datasummary_yw_vo import ScServiceVillageDatasummaryYwPageQueryModel
from module_admin.service.sys_service.login_service import LoginService
from module_admin.service.sc_service.sc_service_village_datasummary_yw_service import ScServiceVillageDatasummaryYwService
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

scServiceVillageDatasummaryYwController = APIRouter(
    prefix="/system/sc_service_village_datasummary_yw", dependencies=[Depends(LoginService.get_current_user)]
)


@scServiceVillageDatasummaryYwController.get(
    "/list",
    response_model=PageResponseModel,
    dependencies=[Depends(CheckPermOrRoleAuth("system:sc_service_village_datasummary_yw:list"))],
)
async def get_sc_service_village_datasummary_yw_list(
    request: Request,
    sc_service_village_datasummary_yw_page_query: ScServiceVillageDatasummaryYwPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
):
    """分页查询运营数据汇总（区县+服务中心+自然村维度）列表"""
    result = await ScServiceVillageDatasummaryYwService.get_sc_service_village_datasummary_yw_list_services(
        query_db, sc_service_village_datasummary_yw_page_query, is_page=True
    )
    return ResponseUtil.success(model_content=result)
