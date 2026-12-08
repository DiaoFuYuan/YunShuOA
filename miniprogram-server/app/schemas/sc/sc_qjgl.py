"""
弃降管理（sc_qjgl）Pydantic 请求/响应模型
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, field_validator


class ScQjglBase(BaseModel):
    """弃降管理 - 基础字段"""
    work_order_no: Optional[str] = None
    local_number: Optional[str] = None
    submitter_name: Optional[str] = None
    submitter_phone: Optional[str] = None
    remote_number: Optional[str] = None
    remote_attribution: Optional[str] = None
    handling_entity: Optional[str] = None
    customer_name: Optional[str] = None
    id_number: Optional[str] = None
    address: Optional[str] = None
    gender: Optional[str] = None
    ethnicity: Optional[str] = None
    work_order_status: Optional[str] = None
    return_reason: Optional[str] = None
    video_path: Optional[str] = None
    image_paths: Optional[str] = None
    supplementary_info: Optional[str] = None
    new_customer_intent: Optional[str] = None
    # ── 打标资源（选填，前端三科目联动提交） ──
    resource_primary: Optional[str] = None
    resource_secondary: Optional[str] = None
    resource_tertiary: Optional[str] = None
    wifi_data_id: Optional[int] = None
    branch_name: Optional[str] = None

    @field_validator("resource_primary", "resource_secondary", "resource_tertiary", mode="before")
    @classmethod
    def _coerce_resource_text(cls, value):
        """兼容前端把目标库编号传成数字的情况，统一按字符串落库。"""
        return None if value is None else str(value)

    # ── WiFi冗余字段（根据wifi_data_id自动匹配） ──
    wifi_operator: Optional[str] = None
    longitude: Optional[float] = None
    latitude: Optional[float] = None
    grid_id: Optional[str] = None
    micro_grid_id: Optional[str] = None
    village_id: Optional[str] = None


class ScQjglCreate(ScQjglBase):
    """创建请求 - 继承全部基础字段"""
    pass


class ScQjglUpdate(BaseModel):
    """更新请求 - 所有字段可选，支持部分更新"""
    work_order_no: Optional[str] = None
    local_number: Optional[str] = None
    submitter_name: Optional[str] = None
    submitter_phone: Optional[str] = None
    remote_number: Optional[str] = None
    remote_attribution: Optional[str] = None
    handling_entity: Optional[str] = None
    customer_name: Optional[str] = None
    id_number: Optional[str] = None
    address: Optional[str] = None
    gender: Optional[str] = None
    ethnicity: Optional[str] = None
    work_order_status: Optional[str] = None
    return_reason: Optional[str] = None
    video_path: Optional[str] = None
    image_paths: Optional[str] = None
    supplementary_info: Optional[str] = None
    new_customer_intent: Optional[str] = None
    # ── 打标资源（选填） ──
    resource_primary: Optional[str] = None
    resource_secondary: Optional[str] = None
    resource_tertiary: Optional[str] = None
    wifi_data_id: Optional[int] = None
    branch_name: Optional[str] = None

    @field_validator("resource_primary", "resource_secondary", "resource_tertiary", mode="before")
    @classmethod
    def _coerce_resource_text(cls, value):
        return None if value is None else str(value)

    # ── WiFi冗余字段 ──
    wifi_operator: Optional[str] = None
    longitude: Optional[float] = None
    latitude: Optional[float] = None
    grid_id: Optional[str] = None
    micro_grid_id: Optional[str] = None
    village_id: Optional[str] = None


class ScQjgl(ScQjglBase):
    """响应模型"""
    id: int
    create_time: Optional[datetime] = None
    update_time: Optional[datetime] = None
    # 只读：历史退回原因（JSON 数组字符串）。不放进 ScQjglBase，
    # 避免客户端在创建/更新时直接写入。
    return_reason_history: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

    @field_validator("resource_primary", "resource_secondary", "resource_tertiary", mode="before")
    @classmethod
    def _empty_resource_default(cls, value):
        """历史记录/未选择时统一返回空字符串，便于页面按原字段名回显。"""
        return "" if value is None else value


class ScQjglPageResponse(BaseModel):
    """分页响应"""
    rows: list[ScQjgl]
    total: int
    page_num: int
    page_size: int


class IdcardRecognizeRequest(BaseModel):
    """身份证 OCR 识别请求"""
    image: str  # 身份证图片 Base64 编码字符串


class IdcardRecognizeResponse(BaseModel):
    """身份证 OCR 识别响应 - 透传 Ecloud 原始结构"""
    state: Optional[str] = None
    requestId: Optional[str] = None
    body: Optional[dict] = None

    model_config = ConfigDict(from_attributes=True)
