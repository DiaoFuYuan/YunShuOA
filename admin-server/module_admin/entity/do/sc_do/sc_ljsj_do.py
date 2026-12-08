"""
sc_ljsj 表 SQLAlchemy 模型（蓝军收集）

对应 biz_CoreData 数据库；表结构由 Functions_web 侧创建并维护，
此处仅声明映射，供 Dash 管理端读写（字段名/类型必须与
Functions_web/backend/app/models/sc/sc_ljsj.py 保持一致）。
"""
from sqlalchemy import Column, DateTime, Integer, String, Text, func, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScLjsj(Base):
    """蓝军收集主表"""

    __tablename__ = "sc_ljsj"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    receipt_no = Column(String(32), nullable=False, unique=True, index=True, comment="工单编号 sc_lgsj_YYYYMMDDHHmmssNN")
    info_type = Column(String(32), nullable=False, index=True, comment="信息类型")
    info_name = Column(String(100), nullable=False, comment="信息名称")
    info_brief = Column(Text, nullable=False, comment="信息简述")

    attachment_paths = Column(
        Text, nullable=True,
        comment="附件路径（JSON 数组，含文件类型，支持图片/视频/文档混合）",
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


bind_table_schema(ScLjsj, BUSINESS_DB_SCHEMA)
