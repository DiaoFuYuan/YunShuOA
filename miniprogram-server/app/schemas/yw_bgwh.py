from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict


class YwBgwhBase(BaseModel):
    name: str
    report_date: date
    city_or_county: Optional[str] = None
    office_location: Optional[str] = None
    terminal_type: Optional[str] = None
    terminal_system: Optional[str] = None
    asset_number: Optional[str] = None
    contact_phone: Optional[str] = None
    fault_desc: Optional[str] = None
    detail_desc: Optional[str] = None
    fault_images: List[str] = []
    fault_videos: List[str] = []


class YwBgwhCreate(YwBgwhBase):
    pass


class YwBgwhUpdate(BaseModel):
    name: Optional[str] = None
    report_date: Optional[date] = None
    city_or_county: Optional[str] = None
    office_location: Optional[str] = None
    terminal_type: Optional[str] = None
    terminal_system: Optional[str] = None
    asset_number: Optional[str] = None
    contact_phone: Optional[str] = None
    fault_desc: Optional[str] = None
    detail_desc: Optional[str] = None
    fault_images: Optional[List[str]] = None
    fault_videos: Optional[List[str]] = None


class YwBgwh(YwBgwhBase):
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
