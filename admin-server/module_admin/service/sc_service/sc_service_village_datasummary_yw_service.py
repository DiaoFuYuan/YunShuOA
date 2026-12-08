"""
运营数据汇总-服务中心维度（sc_service_village_datasummary_yw）业务逻辑层

物化表只读服务：数据由 module_task/datasummary_recalc_job.py 后台重算维护，
此处仅做分页查询透传。
"""
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.sc_service_village_datasummary_yw_dao import ScServiceVillageDatasummaryYwDao
from module_admin.entity.vo.sc_vo.sc_service_village_datasummary_yw_vo import ScServiceVillageDatasummaryYwPageQueryModel


class ScServiceVillageDatasummaryYwService:
    """运营数据汇总（服务中心维度）服务层"""

    @classmethod
    async def get_sc_service_village_datasummary_yw_list_services(
        cls, query_db: AsyncSession, query_object: ScServiceVillageDatasummaryYwPageQueryModel, is_page: bool = False,
    ):
        """分页查询运营数据汇总（服务中心维度）列表"""
        return await ScServiceVillageDatasummaryYwDao.get_sc_service_village_datasummary_yw_list(query_db, query_object, is_page)
