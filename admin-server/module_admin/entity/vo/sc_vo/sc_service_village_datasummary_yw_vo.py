"""
运营数据汇总-服务中心维度（sc_service_village_datasummary_yw）Pydantic 视图模型
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ScServiceVillageDatasummaryYwModel(BaseModel):
    """运营数据汇总行模型（物化表只读）"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    district: Optional[str] = Field(default=None, description="区县")
    service_center: Optional[str] = Field(default=None, description="服务中心")
    village_id: Optional[str] = Field(default=None, description="自然村ID")
    dispatch_count: Optional[int] = Field(default=None, description="派单量（点位去重）")
    dispatch_a_count: Optional[int] = Field(default=None, description="A类派单（电信）")
    dispatch_a_poor_count: Optional[int] = Field(default=None, description="其中A类质差（grid_id含C端差）")
    dispatch_b_count: Optional[int] = Field(default=None, description="B类派单（联通）")
    dispatch_b_poor_count: Optional[int] = Field(default=None, description="其中B类质差（grid_id含C端差）")
    checkin_count: Optional[int] = Field(default=None, description="已打卡量（task_progress_detail点位去重）")
    storage_count: Optional[int] = Field(default=None, description="蓄水量（sc_ckxs点位去重）")
    abandon_count: Optional[int] = Field(default=None, description="弃降量（sc_qjgl点位去重）")
    onsite_done_count: Optional[int] = Field(default=None, description="现场办结量（sc_xcbj点位去重）")
    created_at: Optional[datetime] = Field(default=None, description="创建时间")
    updated_at: Optional[datetime] = Field(default=None, description="更新时间")


class ScServiceVillageDatasummaryYwPageQueryModel(BaseModel):
    """分页查询模型"""
    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（区县/服务中心/自然村ID模糊匹配）")
    district: Optional[str] = Field(default=None, description="区县精确过滤")
    service_center: Optional[str] = Field(default=None, description="服务中心精确过滤")
    begin_time: Optional[str] = Field(default=None, description="统计开始日期（YYYY-MM-DD）")
    end_time: Optional[str] = Field(default=None, description="统计结束日期（YYYY-MM-DD）")
