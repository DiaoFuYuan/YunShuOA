"""
取证收集（sc_qzsj）Pydantic 模式

字段合同见《蓝军收集与取证收集-后端接口改造说明》第 7 节。
type 三类：宣传取证 propaganda / 办理取证 handling / 违规取证 violation。
"""
from datetime import datetime
from typing import Literal, Optional
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field, field_serializer, field_validator, model_validator

from .sc_collection import (
    COLLECTED_TIME_FORMAT,
    DEFAULT_TIME_FORMAT,
    AttachmentOut,
    AttachmentRef,
    format_datetime,
)

EVIDENCE_TYPES: tuple[str, ...] = ("propaganda", "handling", "violation")
REPORTED_FROM_VALUES: tuple[str, ...] = ("DX", "LT")

MAX_ATTACHMENTS = 5
MIN_ATTACHMENTS = 1

_APP_ZONE = ZoneInfo("Asia/Shanghai")


class ScQzsjCreate(BaseModel):
    """创建取证收集记录"""

    type: Literal["propaganda", "handling", "violation"] = Field(..., description="取证类型")
    collected_at: datetime = Field(..., description="取证时间 YYYY-MM-DD HH:mm")

    # 宣传取证
    category: Optional[str] = Field(default=None, max_length=32, description="宣传类别")
    location: Optional[str] = Field(default=None, max_length=100, description="取证地点")
    feedback: Optional[str] = Field(default=None, max_length=1000, description="现场反馈（可选）")

    # 办理 / 违规取证
    reported_from: Optional[str] = Field(default=None, max_length=8, description="举报来源 DX/LT")
    report_type: Optional[str] = Field(default=None, max_length=32, description="举报类型")
    appeal_number: Optional[str] = Field(default=None, max_length=32, description="申诉号码")
    report_problem: Optional[str] = Field(default=None, max_length=500, description="举报问题说明")
    evidence_point: Optional[str] = Field(default=None, max_length=500, description="凭证定位要点")
    related_clause: Optional[str] = Field(default=None, max_length=4000, description="相关条例原文")

    attachments: list[AttachmentRef] = Field(
        default_factory=list,
        min_length=MIN_ATTACHMENTS,
        max_length=MAX_ATTACHMENTS,
        description="附件引用，1–5 个",
    )

    @field_validator("collected_at")
    @classmethod
    def _normalize_collected_at(cls, value: datetime) -> datetime:
        """统一按 Asia/Shanghai 存储为 naive datetime。"""
        if value.tzinfo is not None:
            value = value.astimezone(_APP_ZONE).replace(tzinfo=None)
        return value

    @field_validator(
        "category", "location", "feedback", "reported_from", "report_type",
        "appeal_number", "report_problem", "evidence_point", "related_clause",
    )
    @classmethod
    def _strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("reported_from")
    @classmethod
    def _upper_reported_from(cls, value: Optional[str]) -> Optional[str]:
        return value.upper() if value else value

    @field_validator("appeal_number", mode="before")
    @classmethod
    def _coerce_appeal_number(cls, value):
        """申诉号码一律按字符串保存，避免丢失前导零。"""
        if value is None:
            return None
        return str(value)

    @model_validator(mode="after")
    def _validate_business_rules(self):
        if self.type == "propaganda":
            if not self.category:
                raise ValueError("宣传取证必须填写 category")
            if not self.location:
                raise ValueError("宣传取证必须填写 location")
        else:
            if not self.reported_from:
                raise ValueError("办理/违规取证必须填写 reported_from")
            if self.reported_from not in REPORTED_FROM_VALUES:
                raise ValueError("reported_from 只能为 DX 或 LT")
            if not self.report_type:
                raise ValueError("办理/违规取证必须填写 report_type")
            if not self.appeal_number:
                raise ValueError("办理/违规取证必须填写 appeal_number")
            if not self.report_problem:
                raise ValueError("办理/违规取证必须填写 report_problem")
            if not self.evidence_point:
                raise ValueError("办理/违规取证必须填写 evidence_point")
        return self


class ScQzsjUpdate(BaseModel):
    """更新取证收集记录（仅本人、仅未审查记录）"""

    collected_at: Optional[datetime] = None
    category: Optional[str] = Field(default=None, max_length=32)
    location: Optional[str] = Field(default=None, max_length=100)
    feedback: Optional[str] = Field(default=None, max_length=1000)
    reported_from: Optional[str] = Field(default=None, max_length=8)
    report_type: Optional[str] = Field(default=None, max_length=32)
    appeal_number: Optional[str] = Field(default=None, max_length=32)
    report_problem: Optional[str] = Field(default=None, max_length=500)
    evidence_point: Optional[str] = Field(default=None, max_length=500)
    related_clause: Optional[str] = Field(default=None, max_length=4000)

    @field_validator("collected_at")
    @classmethod
    def _normalize_collected_at(cls, value: Optional[datetime]) -> Optional[datetime]:
        if value is None:
            return None
        if value.tzinfo is not None:
            value = value.astimezone(_APP_ZONE).replace(tzinfo=None)
        return value

    @field_validator(
        "category", "location", "feedback", "reported_from", "report_type",
        "appeal_number", "report_problem", "evidence_point", "related_clause",
    )
    @classmethod
    def _strip_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None

    @field_validator("reported_from")
    @classmethod
    def _valid_reported_from(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.upper()
        if value not in REPORTED_FROM_VALUES:
            raise ValueError("reported_from 只能为 DX 或 LT")
        return value

    @field_validator("appeal_number", mode="before")
    @classmethod
    def _coerce_appeal_number(cls, value):
        """申诉号码一律按字符串保存，避免丢失前导零。"""
        if value is None:
            return None
        return str(value)


class ScQzsjListItem(BaseModel):
    """列表行"""

    id: int
    receipt_no: str
    type: str
    collected_at: Optional[datetime] = None
    location: Optional[str] = None
    reported_from: Optional[str] = None
    report_type: Optional[str] = None
    status: str
    submitted_at: Optional[datetime] = None
    branch_name: Optional[str] = None
    attachment_count: int = 0

    @field_serializer("collected_at", when_used="json")
    def _serialize_collected_at(self, value):
        return format_datetime(value, COLLECTED_TIME_FORMAT)

    @field_serializer("submitted_at", when_used="json")
    def _serialize_submitted_at(self, value):
        return format_datetime(value)


class ScQzsjOut(BaseModel):
    """单条详情"""

    id: int
    receipt_no: str
    type: str
    status: str
    collected_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    category: Optional[str] = None
    location: Optional[str] = None
    feedback: Optional[str] = None
    reported_from: Optional[str] = None
    report_type: Optional[str] = None
    appeal_number: Optional[str] = None
    report_problem: Optional[str] = None
    evidence_point: Optional[str] = None
    related_clause: Optional[str] = None
    created_by: Optional[int] = None
    created_by_name: Optional[str] = None
    branch_name: Optional[str] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_remark: Optional[str] = None
    attachments: list[AttachmentOut] = Field(default_factory=list)

    @field_serializer("collected_at", when_used="json")
    def _serialize_collected_at(self, value):
        return format_datetime(value, COLLECTED_TIME_FORMAT)

    @field_serializer("submitted_at", "reviewed_at", when_used="json")
    def _serialize_time(self, value):
        return format_datetime(value, DEFAULT_TIME_FORMAT)


class ScQzsjPageResponse(BaseModel):
    """列表响应"""

    total: int
    rows: list[ScQzsjListItem]
    page: int
    page_size: int
