"""
蓝军收集 / 取证收集 公共支撑表

- sc_collection_file          附件索引（上传与元信息）
- sc_collection_file_bind     记录-附件绑定（蓝军收集 ljsj 使用，file_id 唯一）
- sc_collection_idempotency   创建接口幂等登记（用户 + 模块 + key 唯一）
- sc_collection_receipt_seq   工单编号原子计数（前缀 + 日期 唯一）

取证收集（qzsj）的附件绑定使用专用表 sc_qzsj_attachment，见
``app.models.sc.sc_qzsj_attachment``。
"""
from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)

from ...core.database import BizBase as Base


class ScCollectionFile(Base):
    """附件索引表（真实文件落在 SC_COLLECTION_UPLOAD_DIR 下）"""

    __tablename__ = "sc_collection_file"
    __table_args__ = (
        Index("ix_sc_collection_file_uploader", "uploaded_by", "created_at"),
        Index("ix_sc_collection_file_expire", "category", "expires_at"),
    )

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
    __table_args__ = (
        UniqueConstraint("file_id", name="uk_sc_collection_bind_file"),
        Index("ix_sc_collection_bind_record", "module", "record_id"),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    file_id = Column(String(36), nullable=False, comment="附件ID")
    module = Column(String(16), nullable=False, comment="业务模块 ljsj/qzsj")
    record_id = Column(Integer, nullable=False, index=True, comment="业务记录ID")
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="绑定时间",
    )


class ScCollectionIdempotency(Base):
    """创建接口幂等登记表"""

    __tablename__ = "sc_collection_idempotency"
    __table_args__ = (
        UniqueConstraint("user_id", "module", "idem_key", name="uk_sc_collection_idem"),
    )

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    user_id = Column(Integer, nullable=False, comment="提交人用户ID")
    module = Column(String(16), nullable=False, comment="业务模块 ljsj/qzsj")
    idem_key = Column(String(64), nullable=False, comment="X-Idempotency-Key")
    request_hash = Column(String(64), nullable=False, comment="请求正文 SHA-256")
    record_id = Column(Integer, nullable=True, comment="首次创建的记录ID")
    receipt_no = Column(String(32), nullable=True, comment="首次创建的工单编号")
    status_code = Column(Integer, nullable=True, comment="首次响应状态码")
    created_at = Column(
        DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"),
        comment="创建时间",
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
