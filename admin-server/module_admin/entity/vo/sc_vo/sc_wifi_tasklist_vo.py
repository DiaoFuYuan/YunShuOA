"""
WiFi任务列表（sc_wifi_tasklist）Pydantic 视图模型
"""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ScWifiTasklistModel(BaseModel):
    """WiFi任务列表Pydantic模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    created_at: Optional[datetime] = Field(default=None, description="创建时间")
    updated_at: Optional[datetime] = Field(default=None, description="更新时间")
    task_name: Optional[str] = Field(default=None, description="任务名称")
    point_count: Optional[int] = Field(default=None, description="点位数量")
    polygon_coords: Optional[str] = Field(default=None, description="多边形坐标")
    point_coords: Optional[str] = Field(default=None, description="点位坐标")
    assigned_user_name: Optional[str] = Field(default=None, description="指派人姓名")
    assigned_user_phone: Optional[str] = Field(default=None, description="指派人电话")
    assigned_user_account: Optional[str] = Field(default=None, description="指派人账号")
    created_by_name: Optional[str] = Field(default=None, description="创建人姓名")
    created_by_phone: Optional[str] = Field(default=None, description="创建人联系方式")
    service_center: Optional[str] = Field(default=None, description="服务中心")
    status: Optional[str] = Field(default=None, description="任务状态")
    filter_conditions: Optional[str] = Field(default=None, description="筛选条件（JSON格式）")
    task_progress_detail: Optional[str] = Field(default=None, description="任务进度详情（JSON格式，记录触客次数）")
    finished_at: Optional[datetime] = Field(default=None, description="完成时间")


class ScWifiTasklistCreateModel(BaseModel):
    """新增WiFi任务列表请求模型（同时兼容 snake_case 和 camelCase）"""

    model_config = ConfigDict(populate_by_name=True)

    task_name: Optional[str] = Field(default=None, validation_alias="taskName", description="任务名称")
    point_count: Optional[int] = Field(default=None, validation_alias="pointCount", description="点位数量")
    polygon_coords: Optional[str] = Field(default=None, validation_alias="polygonCoords", description="多边形坐标")
    point_coords: Optional[str] = Field(default=None, validation_alias="pointCoords", description="点位坐标")
    assigned_user_name: Optional[str] = Field(default=None, validation_alias="assignedUserName", description="指派人姓名")
    assigned_user_phone: Optional[str] = Field(default=None, validation_alias="assignedUserPhone", description="指派人电话")
    assigned_user_account: Optional[str] = Field(default=None, validation_alias="assignedUserAccount", description="指派人账号")
    created_by_name: Optional[str] = Field(default=None, validation_alias="createdByName", description="创建人姓名")
    created_by_phone: Optional[str] = Field(default=None, validation_alias="createdByPhone", description="创建人联系方式")
    service_center: Optional[str] = Field(default=None, validation_alias="serviceCenter", description="服务中心")
    status: Optional[str] = Field(default=None, validation_alias="status", description="任务状态")
    filter_conditions: Optional[str] = Field(default=None, validation_alias="filterConditions", description="筛选条件（JSON格式）")
    task_progress_detail: Optional[str] = Field(default=None, validation_alias="taskProgressDetail", description="任务进度详情（JSON格式，记录触客次数）")
    finished_at: Optional[str] = Field(default=None, validation_alias="finishedAt", description="完成时间")


class ScWifiTasklistUpdateModel(BaseModel):
    """更新WiFi任务列表请求模型（同时兼容 snake_case 和 camelCase）"""

    model_config = ConfigDict(populate_by_name=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    task_name: Optional[str] = Field(default=None, validation_alias="taskName", description="任务名称")
    point_count: Optional[int] = Field(default=None, validation_alias="pointCount", description="点位数量")
    polygon_coords: Optional[str] = Field(default=None, validation_alias="polygonCoords", description="多边形坐标")
    point_coords: Optional[str] = Field(default=None, validation_alias="pointCoords", description="点位坐标")
    assigned_user_name: Optional[str] = Field(default=None, validation_alias="assignedUserName", description="指派人姓名")
    assigned_user_phone: Optional[str] = Field(default=None, validation_alias="assignedUserPhone", description="指派人电话")
    assigned_user_account: Optional[str] = Field(default=None, validation_alias="assignedUserAccount", description="指派人账号")
    created_by_name: Optional[str] = Field(default=None, validation_alias="createdByName", description="创建人姓名")
    created_by_phone: Optional[str] = Field(default=None, validation_alias="createdByPhone", description="创建人联系方式")
    service_center: Optional[str] = Field(default=None, validation_alias="serviceCenter", description="服务中心")
    status: Optional[str] = Field(default=None, validation_alias="status", description="任务状态")
    filter_conditions: Optional[str] = Field(default=None, validation_alias="filterConditions", description="筛选条件（JSON格式）")
    task_progress_detail: Optional[str] = Field(default=None, validation_alias="taskProgressDetail", description="任务进度详情（JSON格式，记录触客次数）")
    finished_at: Optional[str] = Field(default=None, validation_alias="finishedAt", description="完成时间")


class ScWifiTasklistPageQueryModel(BaseModel):
    """分页查询模型"""

    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    task_name: Optional[str] = Field(default=None, description="任务名称（模糊查询）")
    status: Optional[str] = Field(default=None, description="任务状态精确过滤")
    service_center: Optional[str] = Field(default=None, description="服务中心精确过滤")
    assigned_user_account: Optional[str] = Field(default=None, description="指派人账号精确过滤")


class DeleteScWifiTasklistModel(BaseModel):
    """删除模型"""

    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")


class ScWifiTasklistPointModel(BaseModel):
    """任务点位模型（point_coords 数组元素）"""

    model_config = ConfigDict(populate_by_name=True, extra="allow")

    id: int = Field(..., description="点位ID（对应 sc_wifi_data.id）")
    lat: Optional[float] = Field(default=None, description="纬度")
    lng: Optional[float] = Field(default=None, description="经度")


class ScWifiTasklistPointsAddModel(BaseModel):
    """任务点位批量新增请求模型"""

    points: List[ScWifiTasklistPointModel] = Field(..., min_length=1, description="点位列表")
