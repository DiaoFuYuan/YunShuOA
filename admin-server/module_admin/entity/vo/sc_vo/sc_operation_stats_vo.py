"""
运营数据看板（场景化 / 非场景化）统计视图模型
"""
from typing import Optional

from pydantic import BaseModel, Field


class ScOperationStatsQueryModel(BaseModel):
    """运营数据看板统计查询模型"""

    begin_time: Optional[str] = Field(
        default=None, description="统计开始日期（YYYY-MM-DD）"
    )
    end_time: Optional[str] = Field(
        default=None, description="统计结束日期（YYYY-MM-DD）"
    )
    district: Optional[str] = Field(
        default=None,
        description="区县过滤；非场景化按 branch_name 模糊匹配，场景化按 sc_wifi_data.district 精确匹配",
    )
