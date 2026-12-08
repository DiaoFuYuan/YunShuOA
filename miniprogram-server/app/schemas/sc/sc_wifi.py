"""
WiFi 任务/数据 Pydantic 响应模型
"""
import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict


class ScWifiTasklistOut(BaseModel):
    """WiFi任务列表响应模型"""
    id: int
    created_at: Optional[datetime.datetime] = None
    updated_at: Optional[datetime.datetime] = None
    task_name: Optional[str] = None
    point_count: Optional[int] = None
    polygon_coords: Optional[str] = None
    point_coords: Optional[str] = None
    assigned_user_name: Optional[str] = None
    assigned_user_phone: Optional[str] = None
    assigned_user_account: Optional[str] = None
    created_by_name: Optional[str] = None
    created_by_phone: Optional[str] = None
    service_center: Optional[str] = None
    status: Optional[str] = None
    task_progress_detail: Optional[str] = None
    finished_at: Optional[datetime.datetime] = None

    model_config = ConfigDict(from_attributes=True)


class ScWifiTasklistPageResponse(BaseModel):
    """WiFi任务列表分页响应"""
    rows: list[ScWifiTasklistOut]
    total: int
    page_num: int
    page_size: int


class ScWifiDataOut(BaseModel):
    """WiFi采样数据响应模型"""
    id: int
    created_at: Optional[datetime.datetime] = None
    updated_at: Optional[datetime.datetime] = None
    date: Optional[datetime.date] = None
    city: Optional[str] = None
    district: Optional[str] = None
    service_center: Optional[str] = None
    market_grid: Optional[str] = None
    wifi_mac: Optional[str] = None
    wifi_operator: Optional[str] = None
    longitude: Optional[float] = None
    latitude: Optional[float] = None
    building_id: Optional[str] = None
    property_id: Optional[str] = None
    village_id: Optional[str] = None
    grid_id: Optional[str] = None
    micro_grid_id: Optional[str] = None
    connected_devices: Optional[int] = None
    strongest_signal: Optional[float] = None
    total_samples: Optional[int] = None
    poor_samples: Optional[int] = None
    poor_sample_ratio: Optional[float] = None
    my_broadband_other_number: Optional[int] = None
    other_broadband_my_number: Optional[int] = None
    my_broadband_my_number: Optional[int] = None
    other_broadband_other_number: Optional[int] = None
    samples_8_13: Optional[int] = None
    samples_13_18: Optional[int] = None
    samples_18_23: Optional[int] = None
    samples_other: Optional[int] = None
    sample_ratio_8_13: Optional[float] = None
    sample_ratio_13_18: Optional[float] = None
    sample_ratio_18_23: Optional[float] = None
    sample_ratio_other: Optional[float] = None
    concentration_period: Optional[str] = None
    concentration_days_8_13: Optional[int] = None
    concentration_days_13_18: Optional[int] = None
    concentration_days_18_23: Optional[int] = None
    concentration_days_other: Optional[int] = None
    task_status: Optional[str] = None
    finished_at: Optional[datetime.datetime] = None
    ckxs_work_order_status: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

# ────────────────────────────── 状态更新请求体 ──────────────────────────────

class ScWifiDataStatusUpdate(BaseModel):
    """更新 sc_wifi_data.task_status 请求体"""
    task_status: str  # 已完成 / 进行中


class TaskProgressSetRequest(BaseModel):
    """设置任务触客记录（追加单条）请求体"""
    point_id: str  # 点位ID
    visit_count: str  # 触客次数（如："第一次"、"第二次"）
    visit_status: str  # 触客状态（如："不在家"、"已完成"）


class TaskProgressReplaceRequest(BaseModel):
    """整体替换任务进度详情请求体"""
    task_progress_detail: dict  # 完整的进度对象，格式: {"point_id": {"visit_count": "visit_status", ...}, ...}
