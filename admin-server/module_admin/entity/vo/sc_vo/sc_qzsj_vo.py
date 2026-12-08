"""
取证收集（sc_qzsj）Pydantic 视图模型
"""
from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from module_admin.entity.vo.sc_vo.sc_collection_vo import ScCollectionAttachmentModel

# 取证类型枚举：宣传取证 / 办理取证 / 违规取证
QZSJ_TYPES = ("propaganda", "handling", "violation")
QZSJ_TYPE_LABELS = {
    "propaganda": "宣传取证",
    "handling": "办理取证",
    "violation": "违规取证",
}
# 举报来源
QZSJ_REPORTED_FROM = ("DX", "LT")

# 与 type 无关需置空的字段分组（避免切换类型前的隐藏字段进入业务数据）
QZSJ_PROPAGANDA_FIELDS = ("category", "location", "feedback")
QZSJ_EVIDENCE_FIELDS = (
    "reported_from",
    "report_type",
    "appeal_number",
    "report_problem",
    "evidence_point",
    "related_clause",
)


class ScQzsjModel(BaseModel):
    """取证收集完整模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    receipt_no: Optional[str] = Field(default=None, description="工单编号")
    type: Optional[str] = Field(default=None, description="取证类型")
    type_label: Optional[str] = Field(default=None, description="取证类型中文名")
    collected_at: Optional[datetime] = Field(default=None, description="取证时间")

    # ── 宣传取证字段 ──
    category: Optional[str] = Field(default=None, description="宣传类别")
    location: Optional[str] = Field(default=None, description="取证地点")
    feedback: Optional[str] = Field(default=None, description="现场反馈")

    # ── 办理 / 违规取证字段 ──
    reported_from: Optional[str] = Field(default=None, description="举报来源 DX/LT")
    report_type: Optional[str] = Field(default=None, description="举报类型")
    appeal_number: Optional[str] = Field(default=None, description="申诉号码")
    report_problem: Optional[str] = Field(default=None, description="举报问题说明")
    evidence_point: Optional[str] = Field(default=None, description="凭证定位要点")
    related_clause: Optional[str] = Field(default=None, description="相关条例原文")

    status: Optional[str] = Field(default=None, description="状态 submitted/reviewed")

    created_by: Optional[int] = Field(default=None, description="提交人用户ID")
    created_by_name: Optional[str] = Field(default=None, description="提交人姓名")
    created_by_phone: Optional[str] = Field(default=None, description="提交人手机号")
    branch_name: Optional[str] = Field(default=None, description="提交人所属部门全路径（4 级）")
    submitted_at: Optional[datetime] = Field(default=None, description="提交时间")

    reviewed_by: Optional[int] = Field(default=None, description="审查人用户ID")
    reviewed_by_name: Optional[str] = Field(default=None, description="审查人姓名")
    reviewed_at: Optional[datetime] = Field(default=None, description="审查时间")
    review_remark: Optional[str] = Field(default=None, description="审查备注")

    deleted_at: Optional[datetime] = Field(default=None, description="软删除时间")
    created_at: Optional[datetime] = Field(default=None, description="创建时间")
    updated_at: Optional[datetime] = Field(default=None, description="更新时间")

    attachment_paths: Optional[str] = Field(
        default=None,
        description="附件路径（JSON 数组，含 file_id/name/path/file_type/mime_type/size/category）",
    )

    # ── 聚合字段 ──
    attachment_count: Optional[int] = Field(default=None, description="附件数量")
    attachments: Optional[List[ScCollectionAttachmentModel]] = Field(
        default=None, description="附件列表（仅详情接口返回）"
    )


class ScQzsjCreateModel(BaseModel):
    """管理员代建取证收集请求模型"""

    type: Literal["propaganda", "handling", "violation"] = Field(..., description="取证类型")
    collected_at: Optional[datetime] = Field(default=None, description="取证时间（默认当前时间）")

    category: Optional[str] = Field(default=None, description="宣传类别")
    location: Optional[str] = Field(default=None, description="取证地点")
    feedback: Optional[str] = Field(default=None, description="现场反馈")

    reported_from: Optional[str] = Field(default=None, description="举报来源 DX/LT")
    report_type: Optional[str] = Field(default=None, description="举报类型")
    appeal_number: Optional[str] = Field(default=None, description="申诉号码")
    report_problem: Optional[str] = Field(default=None, description="举报问题说明")
    evidence_point: Optional[str] = Field(default=None, description="凭证定位要点")
    related_clause: Optional[str] = Field(default=None, description="相关条例原文")

    created_by: Optional[int] = Field(default=None, description="提交人用户ID（为空则为当前管理员）")
    created_by_name: Optional[str] = Field(default=None, description="提交人姓名快照")
    created_by_phone: Optional[str] = Field(default=None, description="提交人手机号快照")
    submitted_at: Optional[datetime] = Field(default=None, description="提交时间（默认为当前时间）")
    attachment_file_ids: Optional[List[str]] = Field(
        default=None, description="附件ID列表；不传表示不绑定附件"
    )


class ScQzsjUpdateModel(BaseModel):
    """管理员编辑取证收集请求模型（部分字段更新）"""

    type: Optional[Literal["propaganda", "handling", "violation"]] = Field(default=None, description="取证类型")
    collected_at: Optional[datetime] = Field(default=None, description="取证时间")

    category: Optional[str] = Field(default=None, description="宣传类别")
    location: Optional[str] = Field(default=None, description="取证地点")
    feedback: Optional[str] = Field(default=None, description="现场反馈")

    reported_from: Optional[str] = Field(default=None, description="举报来源 DX/LT")
    report_type: Optional[str] = Field(default=None, description="举报类型")
    appeal_number: Optional[str] = Field(default=None, description="申诉号码")
    report_problem: Optional[str] = Field(default=None, description="举报问题说明")
    evidence_point: Optional[str] = Field(default=None, description="凭证定位要点")
    related_clause: Optional[str] = Field(default=None, description="相关条例原文")

    review_remark: Optional[str] = Field(default=None, description="审查备注")
    attachment_file_ids: Optional[List[str]] = Field(
        default=None, description="附件ID列表；不传表示不修改绑定，传空列表表示清空"
    )


class ReviewScQzsjModel(BaseModel):
    """审查操作请求模型"""

    review_remark: Optional[str] = Field(default=None, description="审查备注")
    reviewed: Optional[bool] = Field(default=True, description="True=标记已审查；False=退回未审查")


class ScQzsjPageQueryModel(BaseModel):
    """分页查询模型"""

    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（工单编号/地点/号码/问题）")
    status: Optional[str] = Field(default=None, description="状态 submitted/reviewed")
    type: Optional[str] = Field(default=None, description="取证类型 propaganda/handling/violation")
    created_by: Optional[int] = Field(default=None, description="提交人用户ID")
    begin_time: Optional[str] = Field(default=None, description="取证时间起（YYYY-MM-DD）")
    end_time: Optional[str] = Field(default=None, description="取证时间止（YYYY-MM-DD）")


class DeleteScQzsjModel(BaseModel):
    """删除模型"""

    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")
