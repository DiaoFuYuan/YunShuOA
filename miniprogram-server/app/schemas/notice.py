from pydantic import BaseModel, ConfigDict
from datetime import datetime
from typing import Optional


class NoticeBase(BaseModel):
    notice_title: str
    notice_type: str
    notice_content: Optional[str] = None
    status: Optional[str] = "0"
    is_urgent: Optional[int] = 0
    remark: Optional[str] = None


class Notice(NoticeBase):
    notice_id: int
    create_by: Optional[str] = None
    create_time: Optional[datetime] = None
    update_by: Optional[str] = None
    update_time: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)
