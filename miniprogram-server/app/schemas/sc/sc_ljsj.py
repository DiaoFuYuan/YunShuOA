"""
蓝军收集（sc_ljsj）Pydantic 模式

字段合同见《蓝军收集与取证收集-后端接口改造说明》第 6 节。
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, field_serializer, field_validator

from .sc_collection import (
    DEFAULT_TIME_FORMAT,
    AttachmentOut,
    AttachmentRef,
    format_datetime,
)

# 信息类型枚举：作战类、通报类、政策类、基础信息类、网络类
INFO_TYPES: tuple[str, ...] = (
    "作战类",
    "通报类",
    "政策类",
    "基础信息类",
    "网络类",
)

MAX_ATTACHMENTS = 10
MAX_IMAGES = 9
MAX_DOCUMENTS = 5


class ScLjsjCreate(BaseModel):
    """创建蓝军收集记录"""

    info_type: str = Field(..., max_length=32, description="信息类型")
    info_name: str = Field(..., max_length=100, description="信息名称")
    info_brief: str = Field(..., max_length=1000, description="信息简述")
    attachments: list[AttachmentRef] = Field(
        default_factory=list, max_length=MAX_ATTACHMENTS, description="附件引用，可为空"
    )

    @field_validator("info_type", "info_name", "info_brief")
    @classmethod
    def _strip_text(cls, value: str) -> str:
        value = (value or "").strip()
        if not value:
            raise ValueError("字段不能为空")
        return value

    @field_validator("info_type")
    @classmethod
    def _valid_info_type(cls, value: str) -> str:
        if value not in INFO_TYPES:
            raise ValueError(f"信息类型不合法，仅支持：{'、'.join(INFO_TYPES)}")
        return value


class ScLjsjUpdate(BaseModel):
    """更新蓝军收集记录（仅本人、仅未审查记录）"""

    info_type: Optional[str] = Field(default=None, max_length=32)
    info_name: Optional[str] = Field(default=None, max_length=100)
    info_brief: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("info_type", "info_name", "info_brief")
    @classmethod
    def _strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("字段不能为空")
        return value

    @field_validator("info_type")
    @classmethod
    def _valid_info_type(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and value not in INFO_TYPES:
            raise ValueError(f"信息类型不合法，仅支持：{'、'.join(INFO_TYPES)}")
        return value


class ScLjsjListItem(BaseModel):
    """列表行"""

    id: int
    receipt_no: str
    info_type: str
    info_name: str
    status: str
    submitted_at: Optional[datetime] = None
    branch_name: Optional[str] = None
    attachment_count: int = 0

    @field_serializer("submitted_at", when_used="json")
    def _serialize_submitted_at(self, value):
        return format_datetime(value)


class ScLjsjOut(BaseModel):
    """单条详情"""

    id: int
    receipt_no: str
    status: str
    submitted_at: Optional[datetime] = None
    info_type: str
    info_name: str
    info_brief: str
    created_by: Optional[int] = None
    created_by_name: Optional[str] = None
    branch_name: Optional[str] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_remark: Optional[str] = None
    attachments: list[AttachmentOut] = Field(default_factory=list)

    @field_serializer("submitted_at", "reviewed_at", when_used="json")
    def _serialize_time(self, value):
        return format_datetime(value, DEFAULT_TIME_FORMAT)


class ScLjsjPageResponse(BaseModel):
    """列表响应"""

    total: int
    rows: list[ScLjsjListItem]
    page: int
    page_size: int
