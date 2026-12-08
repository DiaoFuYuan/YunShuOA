"""
蓝军收集（sc_ljsj）SQLAlchemy 模型

对应《蓝军收集与取证收集-后端接口改造说明》第 6 节数据合同。
主表只保存业务正文与审查信息，附件通过 sc_collection_file_bind 关联。
"""
from sqlalchemy import Column, DateTime, Index, Integer, String, Text, func, text

from ...core.database import BizBase as Base


class ScLjsj(Base):
    """蓝军收集主表"""

    __tablename__ = "sc_ljsj"
    __table_args__ = (
        Index("ix_sc_ljsj_creator_submitted", "created_by", "submitted_at", "id"),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    receipt_no = Column(
        String(32), nullable=False, unique=True, index=True,
        comment="工单编号 sc_lgsj_YYYYMMDDHHmmssNN",
    )
    info_type = Column(String(32), nullable=False, index=True, comment="信息类型")
    info_name = Column(String(100), nullable=False, comment="信息名称")
    info_brief = Column(Text, nullable=False, comment="信息简述")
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
