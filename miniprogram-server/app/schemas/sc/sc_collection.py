"""
蓝军收集 / 取证收集 公共 Pydantic 模式

响应时间统一格式：
- 提交/审查时间：YYYY-MM-DD HH:mm:ss
- 取证时间 collected_at：YYYY-MM-DD HH:mm
"""
from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer

Module = Literal["ljsj", "qzsj"]
DEFAULT_TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
COLLECTED_TIME_FORMAT = "%Y-%m-%d %H:%M"


def format_datetime(value: datetime | str | None, pattern: str = DEFAULT_TIME_FORMAT) -> Optional[str]:
    """datetime → 约定格式字符串；已是字符串时原样返回。"""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return value.strftime(pattern)


class AttachmentRef(BaseModel):
    """创建/更新请求中的附件引用（只提交 file_id）"""

    file_id: str = Field(min_length=1, max_length=64, description="上传接口返回的 file_id")


class AttachmentOut(BaseModel):
    """记录详情中的附件元信息"""

    file_id: str
    name: str
    size: int
    type: str = Field(description="image/video/document")
    category: str
    url: str = Field(description="需鉴权的内容接口")
    uploaded_at: Optional[datetime] = None

    @field_serializer("uploaded_at", when_used="json")
    def _serialize_uploaded_at(self, value):
        return format_datetime(value)


class FileUploadOut(BaseModel):
    """上传接口响应"""

    file_id: str
    name: str
    size: int
    type: str
    category: str
    uploaded_at: Optional[datetime] = None
    url: str
    preview_url: Optional[str] = None
    expires_at: Optional[datetime] = None

    @field_serializer("uploaded_at", when_used="json")
    def _serialize_uploaded_at(self, value):
        return format_datetime(value)

    @field_serializer("expires_at", when_used="json")
    def _serialize_expires_at(self, value):
        return format_datetime(value)


class FileMetaOut(FileUploadOut):
    """附件元信息响应（每次读取都重新签发短期链接）"""


class AdminReportItem(BaseModel):
    """管理端列表行"""

    id: int
    module: Module
    receipt_no: str
    status: str
    type: Optional[str] = None
    submitted_at: Optional[datetime] = None
    submitted_by: Optional[str] = None
    submitted_by_phone: Optional[str] = None
    summary: str = ""
    attachment_count: int = 0

    @field_serializer("submitted_at", when_used="json")
    def _serialize_submitted_at(self, value):
        return format_datetime(value)


class AdminReportPage(BaseModel):
    """管理端分页响应"""

    total: int
    rows: list[AdminReportItem]
    page: int
    page_size: int


class ReviewRequest(BaseModel):
    """审查请求"""

    remark: Optional[str] = Field(default=None, max_length=1000, description="审查备注，可为空")


class DeleteResult(BaseModel):
    """删除响应"""

    id: int
    deleted: bool = True


class AdminReviewResult(BaseModel):
    """审查结果"""

    id: int
    module: Module
    status: str
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_remark: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("reviewed_at", when_used="json")
    def _serialize_reviewed_at(self, value):
        return format_datetime(value)
