"""
取证收集（sc_qzsj）SQLAlchemy 模型

对应《蓝军收集与取证收集-后端接口改造说明》第 7 节数据合同。
type 区分宣传取证（propaganda）/ 办理取证（handling）/ 违规取证（violation）；
与当前 type 无关的字段统一存空值，避免切换类型前的隐藏字段进入业务数据。
"""
from sqlalchemy import Column, DateTime, Index, Integer, String, Text, func, text

from ...core.database import BizBase as Base


class ScQzsj(Base):
    """取证收集主表"""

    __tablename__ = "sc_qzsj"
    __table_args__ = (
        Index("ix_sc_qzsj_creator_submitted", "created_by", "submitted_at", "id"),
        Index("ix_sc_qzsj_type_submitted", "type", "submitted_at", "id"),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    receipt_no = Column(
        String(32), nullable=False, unique=True, index=True,
        comment="工单编号 sc_qzsj_YYYYMMDDHHmmssNN",
    )
    type = Column(String(16), nullable=False, index=True, comment="取证类型 propaganda/handling/violation")
    collected_at = Column(DateTime, nullable=False, index=True, comment="取证时间（Asia/Shanghai）")

    # ── 宣传取证字段 ──
    category = Column(String(32), nullable=True, comment="宣传类别（号卡/融合宽带等，可自定义）")
    location = Column(String(100), nullable=True, comment="取证地点")
    feedback = Column(Text, nullable=True, comment="现场反馈（可选）")

    # ── 办理 / 违规取证字段 ──
    reported_from = Column(String(8), nullable=True, comment="举报来源 DX/LT")
    report_type = Column(String(32), nullable=True, comment="举报类型（预设或自定义）")
    appeal_number = Column(String(32), nullable=True, comment="申诉号码")
    report_problem = Column(Text, nullable=True, comment="举报问题说明")
    evidence_point = Column(Text, nullable=True, comment="凭证定位要点")
    related_clause = Column(Text, nullable=True, comment="相关条例原文（中文分号连接）")
    attachment_paths = Column(
        Text, nullable=True,
        comment="附件路径（JSON 数组：file_id/name/path/file_type/mime_type/size/category）",
    )

    status = Column(
        String(20), nullable=False, server_default=text("'submitted'"),
        comment="状态 submitted/reviewed",
    )

    created_by = Column(Integer, nullable=False, index=True, comment="提交人用户ID")
    created_by_name = Column(String(50), nullable=True, comment="提交人姓名快照")
    created_by_phone = Column(String(20), nullable=True, comment="提交人手机号快照")
    branch_name = Column(
        String(255), nullable=True,
        comment="提交人所属部门全路径（4 级部门树）",
    )
    submitted_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        index=True, comment="提交时间（Asia/Shanghai）",
    )

    reviewed_by = Column(Integer, nullable=True, comment="审查人用户ID")
    reviewed_by_name = Column(String(50), nullable=True, comment="审查人姓名快照")
    reviewed_at = Column(DateTime, nullable=True, comment="审查时间")
    review_remark = Column(Text, nullable=True, comment="审查备注")

    deleted_at = Column(DateTime, nullable=True, index=True, comment="软删除时间")
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="创建时间",
    )
    updated_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        onupdate=func.now(), comment="更新时间",
    )
