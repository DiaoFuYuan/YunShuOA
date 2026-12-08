from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field
from typing import Optional


class JkWorkflowModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description='主键ID')
    work_order_no: Optional[str] = Field(default=None, description='工单号')
    business_type: Optional[str] = Field(default=None, description='业务类型')
    submitter_info: Optional[str] = Field(default=None, description='提交人信息')
    reviewer_1: Optional[str] = Field(default=None, description='审核人1')
    review_status_1: Optional[str] = Field(default=None, description='审核状态1')
    reviewer_2: Optional[str] = Field(default=None, description='审核人2')
    review_status_2: Optional[str] = Field(default=None, description='审核状态2')
    reviewer_3: Optional[str] = Field(default=None, description='审核人3')
    review_status_3: Optional[str] = Field(default=None, description='审核状态3')
    reviewer_4: Optional[str] = Field(default=None, description='审核人4')
    review_status_4: Optional[str] = Field(default=None, description='审核状态4')
    reviewer_5: Optional[str] = Field(default=None, description='审核人5')
    review_status_5: Optional[str] = Field(default=None, description='审核状态5')
    reviewer_6: Optional[str] = Field(default=None, description='审核人6')
    review_status_6: Optional[str] = Field(default=None, description='审核状态6')
    reviewer_7: Optional[str] = Field(default=None, description='审核人7')
    review_status_7: Optional[str] = Field(default=None, description='审核状态7')
    reviewer_8: Optional[str] = Field(default=None, description='审核人8')
    review_status_8: Optional[str] = Field(default=None, description='审核状态8')
    reviewer_9: Optional[str] = Field(default=None, description='审核人9')
    review_status_9: Optional[str] = Field(default=None, description='审核状态9')
    reviewer_10: Optional[str] = Field(default=None, description='审核人10')
    review_status_10: Optional[str] = Field(default=None, description='审核状态10')
    remark: Optional[str] = Field(default=None, description='备注')
    create_time: Optional[datetime] = Field(default=None, description='创建时间')
    update_time: Optional[datetime] = Field(default=None, description='更新时间')


class JkWorkflowPageQueryModel(BaseModel):
    page_num: int = Field(default=1, description='当前页码')
    page_size: int = Field(default=10, description='每页记录数')
    keyword: Optional[str] = Field(default=None, description='关键词（工单号/业务类型等）')
    business_type: Optional[str] = Field(default=None, description='业务类型')


class DeleteJkWorkflowModel(BaseModel):
    ids: str = Field(..., description='需要删除的主键ID列表，多个以逗号分隔')
