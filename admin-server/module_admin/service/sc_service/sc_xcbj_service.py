"""
触客蓄水（sc_xcbj）业务逻辑层
"""
from typing import List, Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from exceptions.exception import ServiceException
from module_admin.dao.sc_dao.sc_xcbj_dao import ScXcbjDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.sc_xcbj_vo import (
    DeleteScXcbjModel,
    ScXcbjCreateModel,
    ScXcbjModel,
    ScXcbjPageQueryModel,
    ScXcbjUpdateModel,
)
from utils.common_util import export_list2excel
from utils.log_util import logger
from utils.sc_datasummary_util import mark_dirty


class ScXcbjService:
    """触客蓄水服务层"""

    @classmethod
    async def get_sc_xcbj_list_services(
        cls,
        query_db: AsyncSession,
        query_object: ScXcbjPageQueryModel,
        is_page: bool = False,
        timer: object = None,
        specialty_center: Optional[str] = None,
        specialty_block_all: bool = False,
        district_variants: Optional[List[str]] = None,
    ):
        """获取登记记录列表（分页或不分页）；
        专业管理员叠加服务中心口径（默认参数不生效，现有身份行为不变）"""
        return await ScXcbjDao.get_sc_xcbj_list(
            query_db, query_object, is_page, timer=timer,
            specialty_center=specialty_center, specialty_block_all=specialty_block_all,
            district_variants=district_variants,
        )

    @classmethod
    async def add_sc_xcbj_services(
        cls, request: Request, query_db: AsyncSession, page_object: ScXcbjCreateModel
    ):
        """新增登记记录"""
        try:
            payload = page_object.model_dump(exclude_unset=True)
            dao_obj = ScXcbjModel(**payload)
            await ScXcbjDao.add_sc_xcbj(query_db, dao_obj)
            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="新增成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def edit_sc_xcbj_services(
        cls, request: Request, query_db: AsyncSession, row_id: int, page_object: ScXcbjUpdateModel
    ):
        """更新登记记录（部分字段更新）"""
        try:
            existing = await ScXcbjDao.get_sc_xcbj_detail_by_id(query_db, row_id)
            if existing is None:
                return CrudResponseModel(is_success=False, message="修改失败，数据不存在")

            payload = page_object.model_dump(exclude_unset=True)
            if not payload:
                return CrudResponseModel(is_success=False, message="修改失败，无更新数据")

            await ScXcbjDao.edit_sc_xcbj(query_db, row_id, payload)
            await mark_dirty(query_db)
            await query_db.commit()
            return CrudResponseModel(is_success=True, message="修改成功")
        except Exception as e:
            await query_db.rollback()
            raise e

    @classmethod
    async def delete_sc_xcbj_services(
        cls, request: Request, query_db: AsyncSession, page_object: DeleteScXcbjModel
    ):
        """删除登记记录"""
        if page_object.ids:
            try:
                ids = page_object.ids.split(",")
                await ScXcbjDao.delete_sc_xcbj(query_db, ids)
                await mark_dirty(query_db)
                await query_db.commit()
                return CrudResponseModel(is_success=True, message="删除成功")
            except Exception as e:
                await query_db.rollback()
                raise e
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")

    @classmethod
    async def get_sc_xcbj_detail_services(cls, query_db: AsyncSession, row_id: int):
        """获取单条记录详情"""
        detail = await ScXcbjDao.get_sc_xcbj_detail_by_id(query_db, row_id)
        if detail:
            return ScXcbjModel.model_validate(detail)
        return ScXcbjModel()

    @staticmethod
    async def export_sc_xcbj_list_services(data_list: List):
        """导出登记记录为Excel"""
        columns = [
            "ID",
            "客户姓名",
            "电话号码",
            "关联WiFi数据ID",
            "点位地址",
            "WiFi区县",
            "WiFi服务中心",
            "WiFi运营商",
            "WiFi自然村ID",
            "创建时间",
            "更新时间",
        ]
        new_data = []
        for item in (data_list or []):
            row = {
                "ID": item.get("id", ""),
                "客户姓名": item.get("customer_name", ""),
                "电话号码": item.get("phone_number", ""),
                "关联WiFi数据ID": item.get("wifi_data_id", ""),
                "点位地址": item.get("site_address", ""),
                "WiFi区县": item.get("wifi_district", ""),
                "WiFi服务中心": item.get("wifi_service_center", ""),
                "WiFi运营商": item.get("wifi_operator", ""),
                "WiFi自然村ID": item.get("wifi_village_id", ""),
                "创建时间": item.get("create_time", ""),
                "更新时间": item.get("update_time", ""),
            }
            new_data.append(row)
        return export_list2excel(columns, new_data)
