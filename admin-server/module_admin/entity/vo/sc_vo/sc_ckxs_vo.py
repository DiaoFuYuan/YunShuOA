"""
触客蓄水信息登记（sc_ckxs）Pydantic 视图模型
"""
from datetime import datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ScCkxsModel(BaseModel):
    """触客蓄水信息登记Pydantic模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    work_order_no: Optional[str] = Field(default=None, description="工单号")
    contact_phone: Optional[str] = Field(default=None, description="关键人手机号")
    contact_name: Optional[str] = Field(default=None, description="关键人姓名")
    contact_address: Optional[str] = Field(default=None, description="关键人住址")
    unit_door_number: Optional[str] = Field(default=None, description="具体单元门牌号")
    number_attribution: Optional[str] = Field(default=None, description="号码归属")
    package_tier: Optional[str] = Field(default=None, description="套餐档次")
    actual_consumption: Optional[Decimal] = Field(default=None, description="实际消费")
    broadband_member_count: Optional[int] = Field(default=None, description="宽带成员数")
    next_appointment_time: Optional[datetime] = Field(default=None, description="预约下次办理时间")
    appointment_package_remark: Optional[str] = Field(default=None, description="备注预约套餐")
    app_imgs_path: Optional[str] = Field(default=None, description="APP图片路径")
    inquiry_comparison_path: Optional[str] = Field(default=None, description="问查算比单路径")
    supplementary_info: Optional[str] = Field(default=None, description="补充信息")
    new_customer_intent: Optional[str] = Field(default=None, description="新增客户意向")
    work_order_status: Optional[str] = Field(default=None, description="工单状态")
    return_reason: Optional[str] = Field(default=None, description="退回原因")
    reviewer_name: Optional[str] = Field(default=None, description="审核人员")
    submitter_name: Optional[str] = Field(default=None, description="提交人姓名")
    submitter_phone: Optional[str] = Field(default=None, description="提交人手机号")
    create_time: Optional[datetime] = Field(default=None, description="创建时间")
    update_time: Optional[datetime] = Field(default=None, description="更新时间")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    branch_name: Optional[str] = Field(default=None, description="归属区县分公司")
    # ── WiFi冗余字段（根据wifi_data_id自动匹配） ──
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    grid_id: Optional[str] = Field(default=None, description="所属网格ID")
    micro_grid_id: Optional[str] = Field(default=None, description="微网格ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")


class ScCkxsCreateModel(BaseModel):
    """新增触客蓄水登记请求模型"""
    work_order_no: Optional[str] = Field(default=None, description="工单号")
    contact_phone: Optional[str] = Field(default=None, description="关键人手机号")
    contact_name: Optional[str] = Field(default=None, description="关键人姓名")
    contact_address: Optional[str] = Field(default=None, description="关键人住址")
    unit_door_number: Optional[str] = Field(default=None, description="具体单元门牌号")
    number_attribution: Optional[str] = Field(default=None, description="号码归属")
    package_tier: Optional[str] = Field(default=None, description="套餐档次")
    actual_consumption: Optional[Decimal] = Field(default=None, description="实际消费")
    broadband_member_count: Optional[int] = Field(default=None, description="宽带成员数")
    next_appointment_time: Optional[datetime] = Field(default=None, description="预约下次办理时间")
    appointment_package_remark: Optional[str] = Field(default=None, description="备注预约套餐")
    app_imgs_path: Optional[str] = Field(default=None, description="APP图片路径")
    inquiry_comparison_path: Optional[str] = Field(default=None, description="问查算比单路径")
    supplementary_info: Optional[str] = Field(default=None, description="补充信息")
    new_customer_intent: Optional[str] = Field(default=None, description="新增客户意向")
    work_order_status: Optional[str] = Field(default=None, description="工单状态")
    return_reason: Optional[str] = Field(default=None, description="退回原因")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    # ── WiFi冗余字段 ──
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    grid_id: Optional[str] = Field(default=None, description="所属网格ID")
    micro_grid_id: Optional[str] = Field(default=None, description="微网格ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")


class ScCkxsUpdateModel(BaseModel):
    """更新触客蓄水登记请求模型（部分字段更新）"""
    work_order_no: Optional[str] = Field(default=None, description="工单号")
    contact_phone: Optional[str] = Field(default=None, description="关键人手机号")
    contact_name: Optional[str] = Field(default=None, description="关键人姓名")
    contact_address: Optional[str] = Field(default=None, description="关键人住址")
    unit_door_number: Optional[str] = Field(default=None, description="具体单元门牌号")
    number_attribution: Optional[str] = Field(default=None, description="号码归属")
    package_tier: Optional[str] = Field(default=None, description="套餐档次")
    actual_consumption: Optional[Decimal] = Field(default=None, description="实际消费")
    broadband_member_count: Optional[int] = Field(default=None, description="宽带成员数")
    next_appointment_time: Optional[datetime] = Field(default=None, description="预约下次办理时间")
    appointment_package_remark: Optional[str] = Field(default=None, description="备注预约套餐")
    app_imgs_path: Optional[str] = Field(default=None, description="APP图片路径")
    inquiry_comparison_path: Optional[str] = Field(default=None, description="问查算比单路径")
    supplementary_info: Optional[str] = Field(default=None, description="补充信息")
    new_customer_intent: Optional[str] = Field(default=None, description="新增客户意向")
    work_order_status: Optional[str] = Field(default=None, description="工单状态")
    return_reason: Optional[str] = Field(default=None, description="退回原因")
    submitter_name: Optional[str] = Field(default=None, description="提交人姓名")
    submitter_phone: Optional[str] = Field(default=None, description="提交人手机号")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    # ── WiFi冗余字段 ──
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    grid_id: Optional[str] = Field(default=None, description="所属网格ID")
    micro_grid_id: Optional[str] = Field(default=None, description="微网格ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")


class ScCkxsPageQueryModel(BaseModel):
    """分页查询模型"""
    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（工单号/关键人姓名/手机号）")
    submitter_phone: Optional[str] = Field(default=None, description="提交人手机号精确过滤")
    work_order_status: Optional[str] = Field(default=None, description="工单状态精确过滤")
    wifi_scope: Optional[str] = Field(
        default=None, description="数据范围 scenario/nonScenario；空表示按当前账号权限范围"
    )


class DeleteScCkxsModel(BaseModel):
    """删除模型"""
    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")
