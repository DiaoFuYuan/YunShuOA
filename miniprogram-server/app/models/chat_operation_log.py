from datetime import datetime

from sqlalchemy import BigInteger, Column, DateTime, ForeignKey, Integer, String, Text

from ..core.database import SharedBase as Base


class ChatOperationLog(Base):
    __tablename__ = "wx_chat_operation_logs"

    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(Integer, ForeignKey("wx_chat_messages.id"), index=True, nullable=False)
    operator_id = Column(
        BigInteger, ForeignKey("sys_user.user_id"), index=True, nullable=False
    )
    action = Column(String(30), index=True, nullable=False)
    detail = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True, nullable=False)
