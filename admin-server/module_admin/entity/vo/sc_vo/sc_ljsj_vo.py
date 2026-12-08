"""
蓝军收集（sc_ljsj）Pydantic 视图模型
"""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field

from module_admin.entity.vo.sc_vo.sc_collection_vo import ScCollectionAttachmentModel

# 与小程序端保持一致的信息类型枚举（前端下拉选项）
LJSJ_INFO_TYPES = ("作战类", "通报类", "政策类", "基础信息类", "网络类")


class ScLjsjModel(BaseModel):
    """蓝军收集完整模型"""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description="主键ID")
    receipt_no: Optional[str] = Field(default=None, description="工单编号")
    info_type: Optional[str] = Field(default=None, description="信息类型")
    info_name: Optional[str] = Field(default=None, description="信息名称")
    info_brief: Optional[str] = Field(default=None, description="信息简述")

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


class ScLjsjCreateModel(BaseModel):
    """管理员代建蓝军收集请求模型"""

    info_type: str = Field(..., description="信息类型")
    info_name: str = Field(..., description="信息名称")
    info_brief: str = Field(..., description="信息简述")
    created_by: Optional[int] = Field(default=None, description="提交人用户ID（为空则为当前管理员）")
    created_by_name: Optional[str] = Field(default=None, description="提交人姓名快照")
    created_by_phone: Optional[str] = Field(default=None, description="提交人手机号快照")
    submitted_at: Optional[datetime] = Field(default=None, description="提交时间（默认为当前时间）")
    attachment_file_ids: Optional[List[str]] = Field(
        default=None, description="附件ID列表；不传表示不绑定附件"
    )


class ScLjsjUpdateModel(BaseModel):
    """管理员编辑蓝军收集请求模型（部分字段更新）"""

    info_type: Optional[str] = Field(default=None, description="信息类型")
    info_name: Optional[str] = Field(default=None, description="信息名称")
    info_brief: Optional[str] = Field(default=None, description="信息简述")
    review_remark: Optional[str] = Field(default=None, description="审查备注")
    attachment_file_ids: Optional[List[str]] = Field(
        default=None, description="附件ID列表；不传表示不修改绑定，传空列表表示清空"
    )


class ReviewScLjsjModel(BaseModel):
    """审查操作请求模型"""

    review_remark: Optional[str] = Field(default=None, description="审查备注")
    reviewed: Optional[bool] = Field(default=True, description="True=标记已审查；False=退回未审查")


class ScLjsjPageQueryModel(BaseModel):
    """分页查询模型"""

    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（信息名称/简述/工单编号）")
    status: Optional[str] = Field(default=None, description="状态 submitted/reviewed")
    info_type: Optional[str] = Field(default=None, description="信息类型")
    created_by: Optional[int] = Field(default=None, description="提交人用户ID")
    begin_time: Optional[str] = Field(default=None, description="提交时间起（YYYY-MM-DD）")
    end_time: Optional[str] = Field(default=None, description="提交时间止（YYYY-MM-DD）")


class DeleteScLjsjModel(BaseModel):
    """删除模型"""

    ids: str = Field(..., description="需要删除的主键ID列表，多个以逗号分隔")
