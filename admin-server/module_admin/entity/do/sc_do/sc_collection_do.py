"""
收集模块公共支撑表 SQLAlchemy 模型

- sc_collection_file        附件索引（真实文件落在 SC_COLLECTION_UPLOAD_DIR）
- sc_collection_file_bind   记录-附件绑定（蓝军收集 ljsj 使用）
- sc_qzsj_attachment        取证记录-附件绑定（取证收集 qzsj 使用）
- sc_collection_receipt_seq 工单编号原子计数器

表结构由 Functions_web 侧创建并维护，Dash 管理端只读/写绑定关系与工单编号计数。
"""
from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScCollectionFile(Base):
    """附件索引表"""

    __tablename__ = "sc_collection_file"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    file_id = Column(String(36), nullable=False, unique=True, index=True, comment="对外不透明文件ID（UUID）")
    name = Column(String(255), nullable=False, comment="展示文件名")
    size = Column(BigInteger, nullable=False, default=0, comment="文件字节数")
    file_type = Column(String(16), nullable=False, comment="分类 image/video/document")
    mime_type = Column(String(120), nullable=True, comment="MIME 类型")
    category = Column(String(16), nullable=False, index=True, comment="业务分类 intel/evidence")
    storage_key = Column(String(500), nullable=False, comment="相对存储路径（不对外暴露）")
    uploaded_by = Column(Integer, nullable=False, index=True, comment="上传人用户ID")
    status = Column(
        String(16), nullable=False, server_default=text("'unbound'"),
        comment="状态 unbound/bound/deleted",
    )
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="上传时间",
    )
    expires_at = Column(DateTime, nullable=True, comment="未绑定附件过期时间")
    deleted_at = Column(DateTime, nullable=True, index=True, comment="软删除时间")


class ScCollectionFileBind(Base):
    """记录-附件绑定表（file_id 唯一 → 同一附件只能绑定一个记录）"""

    __tablename__ = "sc_collection_file_bind"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    file_id = Column(String(36), nullable=False, comment="附件ID")
    module = Column(String(16), nullable=False, comment="业务模块 ljsj/qzsj")
    record_id = Column(Integer, nullable=False, index=True, comment="业务记录ID")
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="绑定时间",
    )


class ScQzsjAttachment(Base):
    """取证记录-附件关联表（evidence_id + file_id 联合唯一）"""

    __tablename__ = "sc_qzsj_attachment"
    __table_args__ = (
        UniqueConstraint(
            "evidence_id", "file_id", name="uk_sc_qzsj_attachment_evidence_file"
        ),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    evidence_id = Column(
        Integer, nullable=False, index=True, comment="取证记录ID（sc_qzsj.id）"
    )
    file_id = Column(
        String(36), nullable=False, index=True, unique=True,
        comment="附件ID（sc_collection_file.file_id）",
    )
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="绑定时间",
    )


class ScCollectionReceiptSeq(Base):
    """工单编号原子计数器（按前缀 + 日期）"""

    __tablename__ = "sc_collection_receipt_seq"

    prefix = Column(String(8), primary_key=True, comment="工单编号前缀 INT/EVD")
    biz_date = Column(String(8), primary_key=True, comment="业务日期 YYYYMMDD")
    current_value = Column(Integer, nullable=False, default=0, comment="当前序号")
    updated_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        onupdate=func.now(), comment="更新时间",
    )


bind_table_schema(ScCollectionFile, BUSINESS_DB_SCHEMA)
bind_table_schema(ScCollectionFileBind, BUSINESS_DB_SCHEMA)
bind_table_schema(ScQzsjAttachment, BUSINESS_DB_SCHEMA)
bind_table_schema(ScCollectionReceiptSeq, BUSINESS_DB_SCHEMA)
