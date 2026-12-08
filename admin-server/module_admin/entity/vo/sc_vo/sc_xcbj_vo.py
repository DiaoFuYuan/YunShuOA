"""
触客蓄水（sc_xcbj）Pydantic 视图模型
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ScXcbjModel(BaseModel):
    """触客蓄水Pydantic模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    customer_name: Optional[str] = Field(default=None, description="客户姓名")
    phone_number: Optional[str] = Field(default=None, description="电话号码")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    site_address: Optional[str] = Field(default=None, description="点位地址")
    # ── LEFT JOIN sc_wifi_data 关联字段 ──
    wifi_district: Optional[str] = Field(default=None, description="wifi区县")
    wifi_service_center: Optional[str] = Field(default=None, description="wifi服务中心")
    wifi_operator: Optional[str] = Field(default=None, description="wifi运营商")
    wifi_village_id: Optional[str] = Field(default=None, description="wifi自然村ID")
    create_time: Optional[datetime] = Field(default=None, description="创建时间")
    update_time: Optional[datetime] = Field(default=None, description="更新时间")


class ScXcbjCreateModel(BaseModel):
    """新增客户信息请求模型"""
    customer_name: Optional[str] = Field(default=None, description="客户姓名")
    phone_number: Optional[str] = Field(default=None, description="电话号码")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    site_address: Optional[str] = Field(default=None, description="点位地址")


class ScXcbjUpdateModel(BaseModel):
    """更新客户信息请求模型（部分字段更新）"""
    customer_name: Optional[str] = Field(default=None, description="客户姓名")
    phone_number: Optional[str] = Field(default=None, description="电话号码")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    site_address: Optional[str] = Field(default=None, description="点位地址")


class ScXcbjPageQueryModel(BaseModel):
    """分页查询模型"""
    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（客户姓名/电话号码）")


class DeleteScXcbjModel(BaseModel):
    """删除模型"""
    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")
