"""
WiFi数据（sc_wifi_data）Pydantic 视图模型
"""
from datetime import date, datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ScWifiDataModel(BaseModel):
    """WiFi数据完整模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    created_at: Optional[datetime] = Field(default=None, description="创建时间")
    updated_at: Optional[datetime] = Field(default=None, description="更新时间")
    date: Optional[str] = Field(default=None, description="日期")
    city: Optional[str] = Field(default=None, description="地市")
    district: Optional[str] = Field(default=None, description="区县")
    service_center: Optional[str] = Field(default=None, description="服务中心")
    market_grid: Optional[str] = Field(default=None, description="市场网格")
    wifi_mac: Optional[str] = Field(default=None, description="WiFi Mac")
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    building_id: Optional[str] = Field(default=None, description="归属楼宇ID")
    property_id: Optional[str] = Field(default=None, description="归属物业点ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")
    grid_id: Optional[str] = Field(default=None, description="所属自然村CH端质差分析")
    micro_grid_id: Optional[str] = Field(default=None, description="WIFI设备覆盖分析")
    connected_devices: Optional[int] = Field(default=None, description="连接手机数")
    strongest_signal: Optional[float] = Field(default=None, description="最强WIFI信号强度")
    total_samples: Optional[int] = Field(default=None, description="WIFI总采样点")
    poor_samples: Optional[int] = Field(default=None, description="WIFI质差采样点(-70)")
    poor_sample_ratio: Optional[float] = Field(default=None, description="WIFI质差采样点占比(-70)")
    my_broadband_other_number: Optional[int] = Field(default=None, description="我宽异号数")
    other_broadband_my_number: Optional[int] = Field(default=None, description="异宽我号数")
    my_broadband_my_number: Optional[int] = Field(default=None, description="我宽我号数")
    other_broadband_other_number: Optional[int] = Field(default=None, description="异宽异号数")
    samples_8_13: Optional[int] = Field(default=None, description="WIFI采样点数(8~13点)")
    samples_13_18: Optional[int] = Field(default=None, description="WIFI采样点数(13~18点)")
    samples_18_23: Optional[int] = Field(default=None, description="WIFI采样点数(18~23点)")
    samples_other: Optional[int] = Field(default=None, description="WIFI采样点数(其他时段)")
    sample_ratio_8_13: Optional[float] = Field(default=None, description="WIFI采样点占比(8~13点)")
    sample_ratio_13_18: Optional[float] = Field(default=None, description="WIFI采样点占比(13~18点)")
    sample_ratio_18_23: Optional[float] = Field(default=None, description="WIFI采样点占比(18~23点)")
    sample_ratio_other: Optional[float] = Field(default=None, description="WIFI采样点占比(其他时段)")
    concentration_period: Optional[str] = Field(default=None, description="WIFI用户集中时段")
    concentration_days_8_13: Optional[int] = Field(default=None, description="WIFI用户集中天数(8~13点)")
    concentration_days_13_18: Optional[int] = Field(default=None, description="WIFI用户集中天数(13~18点)")
    concentration_days_18_23: Optional[int] = Field(default=None, description="WIFI用户集中天数(18~23点)")
    concentration_days_other: Optional[int] = Field(default=None, description="WIFI用户集中天数(其他时段)")
    task_status: Optional[str] = Field(default=None, description="任务状态")
    finished_at: Optional[datetime] = Field(default=None, description="完成时间")

    @field_validator("date", mode="before")
    @classmethod
    def _coerce_date_to_str(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        if isinstance(v, date):
            return v.isoformat()
        return str(v)


class ScWifiDataCreateModel(BaseModel):
    """新增WiFi数据请求模型"""

    date: Optional[str] = Field(default=None, description="日期")
    city: Optional[str] = Field(default=None, description="地市")
    district: Optional[str] = Field(default=None, description="区县")
    service_center: Optional[str] = Field(default=None, description="服务中心")
    market_grid: Optional[str] = Field(default=None, description="市场网格")
    wifi_mac: Optional[str] = Field(default=None, description="WiFi Mac")
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    building_id: Optional[str] = Field(default=None, description="归属楼宇ID")
    property_id: Optional[str] = Field(default=None, description="归属物业点ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")
    grid_id: Optional[str] = Field(default=None, description="所属自然村CH端质差分析")
    micro_grid_id: Optional[str] = Field(default=None, description="WIFI设备覆盖分析")
    connected_devices: Optional[int] = Field(default=None, description="连接手机数")
    strongest_signal: Optional[float] = Field(default=None, description="最强WIFI信号强度")
    total_samples: Optional[int] = Field(default=None, description="WIFI总采样点")
    poor_samples: Optional[int] = Field(default=None, description="WIFI质差采样点(-70)")
    poor_sample_ratio: Optional[float] = Field(default=None, description="WIFI质差采样点占比(-70)")
    my_broadband_other_number: Optional[int] = Field(default=None, description="我宽异号数")
    other_broadband_my_number: Optional[int] = Field(default=None, description="异宽我号数")
    my_broadband_my_number: Optional[int] = Field(default=None, description="我宽我号数")
    other_broadband_other_number: Optional[int] = Field(default=None, description="异宽异号数")
    samples_8_13: Optional[int] = Field(default=None, description="WIFI采样点数(8~13点)")
    samples_13_18: Optional[int] = Field(default=None, description="WIFI采样点数(13~18点)")
    samples_18_23: Optional[int] = Field(default=None, description="WIFI采样点数(18~23点)")
    samples_other: Optional[int] = Field(default=None, description="WIFI采样点数(其他时段)")
    sample_ratio_8_13: Optional[float] = Field(default=None, description="WIFI采样点占比(8~13点)")
    sample_ratio_13_18: Optional[float] = Field(default=None, description="WIFI采样点占比(13~18点)")
    sample_ratio_18_23: Optional[float] = Field(default=None, description="WIFI采样点占比(18~23点)")
    sample_ratio_other: Optional[float] = Field(default=None, description="WIFI采样点占比(其他时段)")
    concentration_period: Optional[str] = Field(default=None, description="WIFI用户集中时段")
    concentration_days_8_13: Optional[int] = Field(default=None, description="WIFI用户集中天数(8~13点)")
    concentration_days_13_18: Optional[int] = Field(default=None, description="WIFI用户集中天数(13~18点)")
    concentration_days_18_23: Optional[int] = Field(default=None, description="WIFI用户集中天数(18~23点)")
    concentration_days_other: Optional[int] = Field(default=None, description="WIFI用户集中天数(其他时段)")
    task_status: Optional[str] = Field(default=None, description="任务状态")
    finished_at: Optional[str] = Field(default=None, description="完成时间")


class ScWifiDataUpdateModel(BaseModel):
    """更新WiFi数据请求模型"""

    id: Optional[int] = Field(default=None, description="主键ID")
    date: Optional[str] = Field(default=None, description="日期")
    city: Optional[str] = Field(default=None, description="地市")
    district: Optional[str] = Field(default=None, description="区县")
    service_center: Optional[str] = Field(default=None, description="服务中心")
    market_grid: Optional[str] = Field(default=None, description="市场网格")
    wifi_mac: Optional[str] = Field(default=None, description="WiFi Mac")
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    longitude: Optional[float] = Field(default=None, description="wifi设备经度")
    latitude: Optional[float] = Field(default=None, description="wifi设备纬度")
    building_id: Optional[str] = Field(default=None, description="归属楼宇ID")
    property_id: Optional[str] = Field(default=None, description="归属物业点ID")
    village_id: Optional[str] = Field(default=None, description="归属自然村ID")
    grid_id: Optional[str] = Field(default=None, description="所属自然村CH端质差分析")
    micro_grid_id: Optional[str] = Field(default=None, description="WIFI设备覆盖分析")
    connected_devices: Optional[int] = Field(default=None, description="连接手机数")
    strongest_signal: Optional[float] = Field(default=None, description="最强WIFI信号强度")
    total_samples: Optional[int] = Field(default=None, description="WIFI总采样点")
    poor_samples: Optional[int] = Field(default=None, description="WIFI质差采样点(-70)")
    poor_sample_ratio: Optional[float] = Field(default=None, description="WIFI质差采样点占比(-70)")
    my_broadband_other_number: Optional[int] = Field(default=None, description="我宽异号数")
    other_broadband_my_number: Optional[int] = Field(default=None, description="异宽我号数")
    my_broadband_my_number: Optional[int] = Field(default=None, description="我宽我号数")
    other_broadband_other_number: Optional[int] = Field(default=None, description="异宽异号数")
    samples_8_13: Optional[int] = Field(default=None, description="WIFI采样点数(8~13点)")
    samples_13_18: Optional[int] = Field(default=None, description="WIFI采样点数(13~18点)")
    samples_18_23: Optional[int] = Field(default=None, description="WIFI采样点数(18~23点)")
    samples_other: Optional[int] = Field(default=None, description="WIFI采样点数(其他时段)")
    sample_ratio_8_13: Optional[float] = Field(default=None, description="WIFI采样点占比(8~13点)")
    sample_ratio_13_18: Optional[float] = Field(default=None, description="WIFI采样点占比(13~18点)")
    sample_ratio_18_23: Optional[float] = Field(default=None, description="WIFI采样点占比(18~23点)")
    sample_ratio_other: Optional[float] = Field(default=None, description="WIFI采样点占比(其他时段)")
    concentration_period: Optional[str] = Field(default=None, description="WIFI用户集中时段")
    concentration_days_8_13: Optional[int] = Field(default=None, description="WIFI用户集中天数(8~13点)")
    concentration_days_13_18: Optional[int] = Field(default=None, description="WIFI用户集中天数(13~18点)")
    concentration_days_18_23: Optional[int] = Field(default=None, description="WIFI用户集中天数(18~23点)")
    concentration_days_other: Optional[int] = Field(default=None, description="WIFI用户集中天数(其他时段)")
    task_status: Optional[str] = Field(default=None, description="任务状态")
    finished_at: Optional[str] = Field(default=None, description="完成时间")


class ScWifiDataPageQueryModel(BaseModel):
    """分页查询模型"""

    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    city: Optional[str] = Field(default=None, description="地市")
    district: Optional[str] = Field(default=None, description="区县")
    service_center: Optional[str] = Field(default=None, description="服务中心")
    wifi_mac: Optional[str] = Field(default=None, description="WiFi Mac（模糊查询）")
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    task_status: Optional[str] = Field(default=None, description="任务状态")
    date: Optional[str] = Field(default=None, description="日期（YYYY-MM-DD）")
    force_refresh: bool = Field(default=False, description="是否跳过Redis缓存，直接查询数据库")

    # 地图视野范围查询参数（四个必须同时传递，否则视为不启用 bbox 过滤）
    min_lng: Optional[float] = Field(default=None, description="视野西侧经度")
    min_lat: Optional[float] = Field(default=None, description="视野南侧纬度")
    max_lng: Optional[float] = Field(default=None, description="视野东侧经度")
    max_lat: Optional[float] = Field(default=None, description="视野北侧纬度")


class ScWifiSyncMetaModel(BaseModel):
    """sync-meta 接口响应模型"""

    total: int = Field(default=0, description="数据总数")
    max_id: int = Field(default=0, description="最大主键ID")
    max_updated_at: Optional[str] = Field(default=None, description="最大更新时间（ISO格式）")


class ScWifiPointOperatorModel(BaseModel):
    """单个点位的运营商标识信息（地图派单详情抽屉用）"""

    id: int = Field(..., description="点位ID")
    wifi_operator: Optional[str] = Field(default=None, description="WIFI运营商")
    district: Optional[str] = Field(default=None, description="区县")
    service_center: Optional[str] = Field(default=None, description="服务中心")


class ScWifiPointOperatorResponse(BaseModel):
    """按点位ID批量查询运营商响应模型

    missing_ids 用于让前端区分「点位已失效（记录被清空/重导后ID变化）」
    与「无运营商字段」，避免把缺失误显示成没有 A/B 标识。
    """

    items: List[ScWifiPointOperatorModel] = Field(default_factory=list, description="查到的点位信息")
    missing_ids: List[int] = Field(default_factory=list, description="数据库中不存在的点位ID")


class DeleteScWifiDataModel(BaseModel):
    """删除模型"""

    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")


class ScWifiDataBulkCreateModel(BaseModel):
    """批量新增WiFi数据请求模型"""

    rows: List[ScWifiDataCreateModel] = Field(..., description="待导入的数据行列表", min_length=1, max_length=10000)


class BulkImportErrorItem(BaseModel):
    """批量导入错误项"""

    row_index: int = Field(..., description="行号（从0开始，对应请求中数组下标）")
    message: str = Field(..., description="错误信息")


class ScWifiDataBulkImportResponse(BaseModel):
    """批量导入响应模型"""

    total: int = Field(..., description="总行数")
    success: int = Field(..., description="成功行数")
    failed: int = Field(..., description="失败行数")
    errors: List[BulkImportErrorItem] = Field(default_factory=list, description="错误详情列表")
