from datetime import datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict


class ScCkxsBase(BaseModel):
    """宽带信息登记 - 基础字段"""
    work_order_no: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_name: Optional[str] = None
    contact_address: Optional[str] = None
    unit_door_number: Optional[str] = None
    number_attribution: Optional[str] = None
    package_tier: Optional[str] = None
    actual_consumption: Optional[Decimal] = None
    broadband_member_count: Optional[int] = None
    next_appointment_time: Optional[datetime] = None
    appointment_package_remark: Optional[str] = None
    app_imgs_path: Optional[str] = None
    inquiry_comparison_path: Optional[str] = None
    supplementary_info: Optional[str] = None
    new_customer_intent: Optional[str] = None
    work_order_status: Optional[str] = None
    return_reason: Optional[str] = None
    submitter_name: Optional[str] = None
    submitter_phone: Optional[str] = None
    branch_name: Optional[str] = None
    wifi_data_id: Optional[int] = None
    # ── WiFi冗余字段（根据wifi_data_id自动匹配） ──
    wifi_operator: Optional[str] = None
    longitude: Optional[float] = None
    latitude: Optional[float] = None
    grid_id: Optional[str] = None
    micro_grid_id: Optional[str] = None
    village_id: Optional[str] = None


class ScCkxsCreate(ScCkxsBase):
    """创建请求 - 继承全部基础字段"""
    pass


class ScCkxsUpdate(BaseModel):
    """更新请求 - 所有字段可选，支持部分更新"""
    work_order_no: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_name: Optional[str] = None
    contact_address: Optional[str] = None
    unit_door_number: Optional[str] = None
    number_attribution: Optional[str] = None
    package_tier: Optional[str] = None
    actual_consumption: Optional[Decimal] = None
    broadband_member_count: Optional[int] = None
    next_appointment_time: Optional[datetime] = None
    appointment_package_remark: Optional[str] = None
    app_imgs_path: Optional[str] = None
    inquiry_comparison_path: Optional[str] = None
    supplementary_info: Optional[str] = None
    new_customer_intent: Optional[str] = None
    work_order_status: Optional[str] = None
    return_reason: Optional[str] = None
    submitter_name: Optional[str] = None
    submitter_phone: Optional[str] = None
    branch_name: Optional[str] = None
    wifi_data_id: Optional[int] = None
    # ── WiFi冗余字段 ──
    wifi_operator: Optional[str] = None
    longitude: Optional[float] = None
    latitude: Optional[float] = None
    grid_id: Optional[str] = None
    micro_grid_id: Optional[str] = None
    village_id: Optional[str] = None


class ScCkxs(ScCkxsBase):
    """响应模型"""
    id: int
    create_time: Optional[datetime] = None
    update_time: Optional[datetime] = None
    error_msg: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class ScCkxsPageResponse(BaseModel):
    """分页响应"""
    rows: list[ScCkxs]
    total: int
    page_num: int
    page_size: int
