"""
工单附件物理文件清理队列数据模型

工单（sc_ckxs / sc_qjgl）删除或重新提交时，在同一数据库事务内登记待删除的物理文件；
事务提交后立即删除，删除失败的文件保留在队列中，由后台补偿循环按指数退避重试。
"""
from sqlalchemy import BigInteger, Column, DateTime, Integer, String, func, text

from ...core.database import BizBase as Base


class ScFileCleanupQueue(Base):
    """附件物理文件清理队列表"""
    __tablename__ = "sc_file_cleanup_queue"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    # ── 溯源信息（仅用于日志排查，不设外键） ──
    biz_type = Column(String(32), nullable=False, comment="业务类型: ckxs/qjgl")
    work_order_id = Column(Integer, nullable=False, index=True, comment="原工单记录ID（仅日志追溯）")
    work_order_no = Column(String(100), nullable=True, comment="原工单号（仅日志追溯）")
    wifi_data_id = Column(BigInteger, nullable=True, comment="关联sc_wifi_data表ID（仅日志追溯）")
    # ── 文件信息 ──
    url_path = Column(String(500), nullable=False, comment="DB 中存储的原始相对 URL")
    file_path = Column(String(500), nullable=False, comment="解析后的服务器物理文件路径")
    # ── 清理状态 ──
    status = Column(String(16), nullable=False, default="pending", index=True, comment="pending/done/failed")
    attempts = Column(Integer, nullable=False, default=0, comment="已尝试删除次数")
    max_attempts = Column(Integer, nullable=False, default=5, comment="最大尝试次数，超过后标记 failed")
    next_retry_at = Column(DateTime, nullable=True, comment="下次重试时间，NULL 表示可立即处理")
    last_error = Column(String(500), nullable=True, comment="最近一次删除失败原因")
    deleted_at = Column(DateTime, nullable=True, comment="物理删除成功时间")
    # ── 时间戳 ──
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        # server_onupdate 无效（不会生成 DB 的 ON UPDATE），改用 onupdate=func.now()；
        # 本表的调度依据是独立的 next_retry_at，update_time 无特殊语义。
        onupdate=func.now(),
        comment="更新时间",
    )
