"""
触客蓄水（sc_xcbj）Pydantic 模式
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict


class ScXcbjBase(BaseModel):
    """触客蓄水 - 基础字段"""
    customer_name: Optional[str] = None
    # 电话号码：11位号码,或"本网号码/异网号码"双号码格式,如18900000000/15300000000
    phone_number: Optional[str] = None
    wifi_data_id: Optional[int] = None
    site_address: Optional[str] = None


class ScXcbjCreate(ScXcbjBase):
    """创建请求 - 继承全部基础字段"""
    pass


class ScXcbjUpdate(BaseModel):
    """更新请求 - 所有字段可选，支持部分更新"""
    customer_name: Optional[str] = None
    phone_number: Optional[str] = None
    wifi_data_id: Optional[int] = None
    site_address: Optional[str] = None


class ScXcbj(ScXcbjBase):
    """响应模型"""
    id: int
    create_time: Optional[datetime] = None
    update_time: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class ScXcbjPageResponse(BaseModel):
    """分页响应"""
    rows: list[ScXcbj]
    total: int
    page_num: int
    page_size: int
