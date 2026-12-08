"""
弃降管理（sc_qjgl）Pydantic 视图模型
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ScQjglModel(BaseModel):
    """弃降管理Pydantic模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    work_order_no: Optional[str] = Field(default=None, description="工单号")
    local_number: Optional[str] = Field(default=None, description="本网号码")
    submitter_name: Optional[str] = Field(default=None, description="提交人姓名")
    submitter_phone: Optional[str] = Field(default=None, description="提交人联系方式")
    remote_number: Optional[str] = Field(default=None, description="异网号码")
    remote_attribution: Optional[str] = Field(default=None, description="异网归属（异网运营商/区域）")
    handling_entity: Optional[str] = Field(default=None, description="办理主体")
    customer_name: Optional[str] = Field(default=None, description="客户姓名")
    id_number: Optional[str] = Field(default=None, description="身份证号")
    address: Optional[str] = Field(default=None, description="住址")
    gender: Optional[str] = Field(default=None, description="性别")
    ethnicity: Optional[str] = Field(default=None, description="民族")
    work_order_status: Optional[str] = Field(default=None, description="工单状态")
    return_reason: Optional[str] = Field(default=None, description="退回原因")
    return_reason_history: Optional[str] = Field(
        default=None, description="历史退回原因（JSON数组：time/reason/reviewer/status/source）"
    )
    video_path: Optional[str] = Field(default=None, description="上传视频路径")
    image_paths: Optional[str] = Field(default=None, description="上传现场照片路径（JSON数组）")
    supplementary_info: Optional[str] = Field(default=None, description="补充信息")
    new_customer_intent: Optional[str] = Field(default=None, description="新增客户意向")
    resource_primary: Optional[str] = Field(default=None, description="打标资源-一级科目名称")
    resource_secondary: Optional[str] = Field(default=None, description="打标资源-二级科目名称")
    resource_tertiary: Optional[str] = Field(default=None, description="打标资源-目标库编号")
    reviewer_name: Optional[str] = Field(default=None, description="审核人员")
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


class ScQjglCreateModel(BaseModel):
    """新增弃降管理请求模型"""
    work_order_no: Optional[str] = Field(default=None, description="工单号")
    local_number: Optional[str] = Field(default=None, description="本网号码")
    submitter_name: Optional[str] = Field(default=None, description="提交人姓名")
    submitter_phone: Optional[str] = Field(default=None, description="提交人联系方式")
    remote_number: Optional[str] = Field(default=None, description="异网号码")
    remote_attribution: Optional[str] = Field(default=None, description="异网归属（异网运营商/区域）")
    handling_entity: Optional[str] = Field(default=None, description="办理主体")
    customer_name: Optional[str] = Field(default=None, description="客户姓名")
    id_number: Optional[str] = Field(default=None, description="身份证号")
    address: Optional[str] = Field(default=None, description="住址")
    gender: Optional[str] = Field(default=None, description="性别")
    ethnicity: Optional[str] = Field(default=None, description="民族")
    work_order_status: Optional[str] = Field(default=None, description="工单状态")
    return_reason: Optional[str] = Field(default=None, description="退回原因")
    video_path: Optional[str] = Field(default=None, description="上传视频路径")
    image_paths: Optional[str] = Field(default=None, description="上传现场照片路径（JSON数组）")
    supplementary_info: Optional[str] = Field(default=None, description="补充信息")
    new_customer_intent: Optional[str] = Field(default=None, description="新增客户意向")
    resource_primary: Optional[str] = Field(default=None, description="打标资源-一级科目名称")
    resource_secondary: Optional[str] = Field(default=None, description="打标资源-二级科目名称")
    resource_tertiary: Optional[str] = Field(default=None, description="打标资源-目标库编号")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")
    # ── WiFi冗余字段 ──
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    grid_id: Optional[str] = Field(default=None, description="所属网格ID")
    micro_grid_id: Optional[str] = Field(default=None, description="微网格ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")


class ScQjglUpdateModel(BaseModel):
    """更新弃降管理请求模型（部分字段更新）"""
    work_order_no: Optional[str] = Field(default=None, description="工单号")
    local_number: Optional[str] = Field(default=None, description="本网号码")
    submitter_name: Optional[str] = Field(default=None, description="提交人姓名")
    submitter_phone: Optional[str] = Field(default=None, description="提交人联系方式")
    remote_number: Optional[str] = Field(default=None, description="异网号码")
    remote_attribution: Optional[str] = Field(default=None, description="异网归属（异网运营商/区域）")
    handling_entity: Optional[str] = Field(default=None, description="办理主体")
    customer_name: Optional[str] = Field(default=None, description="客户姓名")
    id_number: Optional[str] = Field(default=None, description="身份证号")
    address: Optional[str] = Field(default=None, description="住址")
    gender: Optional[str] = Field(default=None, description="性别")
    ethnicity: Optional[str] = Field(default=None, description="民族")
    work_order_status: Optional[str] = Field(default=None, description="工单状态")
    return_reason: Optional[str] = Field(default=None, description="退回原因")
    video_path: Optional[str] = Field(default=None, description="上传视频路径")
    image_paths: Optional[str] = Field(default=None, description="上传现场照片路径（JSON数组）")
    supplementary_info: Optional[str] = Field(default=None, description="补充信息")
    new_customer_intent: Optional[str] = Field(default=None, description="新增客户意向")
    resource_primary: Optional[str] = Field(default=None, description="打标资源-一级科目名称")
    resource_secondary: Optional[str] = Field(default=None, description="打标资源-二级科目名称")
    resource_tertiary: Optional[str] = Field(default=None, description="打标资源-目标库编号")
    wifi_data_id: Optional[int] = Field(default=None, description="关联sc_wifi_data表ID")


class ScQjglPageQueryModel(BaseModel):
    """分页查询模型"""
    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（工单号/客户姓名/本网号码）")
    submitter_phone: Optional[str] = Field(default=None, description="提交人联系方式精确过滤")
    work_order_status: Optional[str] = Field(default=None, description="工单状态精确过滤")
    wifi_scope: Optional[str] = Field(
        default=None, description="数据范围 scenario/nonScenario；空表示按当前账号权限范围"
    )


class DeleteScQjglModel(BaseModel):
    """删除模型"""
    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")
