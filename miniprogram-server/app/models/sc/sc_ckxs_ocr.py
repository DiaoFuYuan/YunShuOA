"""
话费账单 OCR 识别结果模型

sc_ckxs_ocrdata  主表：一次 OCR 一条数据
                  （page_title + current_login_number + source_work_order_no + created_at）
sc_ckxs_ocrcheck  查重表：一个手机号/宽带账号/图片哈希一条数据（联合唯一索引去重）
"""

from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, String, text
from sqlalchemy.dialects.mysql import TINYINT

from ...core.database import BizBase as Base


class ScCkxsOcrdata(Base):
    """话费账单 OCR 识别结果主表"""
    __tablename__ = "sc_ckxs_ocrdata"

    id = Column(BigInteger, primary_key=True, autoincrement=True, comment="OCR结果ID")
    page_title = Column(
        String(50),
        nullable=False,
        default="话费账单",
        comment="页面标题",
    )
    current_login_number = Column(
        String(20),
        nullable=False,
        comment="OCR识别到的当前登录号",
    )
    # WHY (2026-09-23): 图片指纹查重只能回答「这张图提交过吗」，无法回答
    #   「与哪个工单重复」—— sc_ckxs_ocrdata 与 sc_ckxs 之间原本没有任何连接键，
    #   因此管理员看到「重复拒绝」时无法追溯首次提交来源。
    #   此列记录产生该指纹/号码的工单号，使查重明细可反查到来源工单。
    #   历史数据为 NULL（当时未记录，无法回溯）。
    source_work_order_no = Column(
        String(100),
        nullable=True,
        index=True,
        comment="来源工单号（首次提交该图片/号码的工单，用于追溯）",
    )
    created_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        comment="创建时间",
    )


class ScCkxsOcrcheck(Base):
    """话费账单 OCR 手机号和宽带账号查重表"""
    __tablename__ = "sc_ckxs_ocrcheck"

    id = Column(BigInteger, primary_key=True, autoincrement=True, comment="查重明细ID")
    ocr_result_id = Column(
        BigInteger,
        ForeignKey("sc_ckxs_ocrdata.id", ondelete="CASCADE"),
        nullable=False,
        comment="关联 sc_ckxs_ocrdata.id",
    )
    page_title = Column(
        String(50),
        nullable=False,
        default="话费账单",
        comment="页面标题",
    )
    identifier_type = Column(
        TINYINT,
        nullable=False,
        comment="号码类型：1=手机号，2=宽带账号",
    )
    identifier_value = Column(
        String(100),
        nullable=False,
        comment="标准化后的手机号或宽带账号",
    )
    created_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP"),
        comment="创建时间",
    )
