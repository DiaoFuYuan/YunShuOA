from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class MessageSendRequest(BaseModel):
    to_user_id: int = Field(..., gt=0)
    content: str = Field(..., min_length=1, max_length=2000)


class MessageRevokeRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=200)


class MessageDTO(BaseModel):
    id: int
    session_id: int
    from_user_id: int
    to_user_id: int
    content: str
    is_sensitive: bool
    receiver_visible: bool
    is_revoked: bool
    is_read: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MessagesPageResponse(BaseModel):
    items: List[MessageDTO]
    page: int
    size: int
    total: int


class SessionPeerInfo(BaseModel):
    user_id: int
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class SessionDTO(BaseModel):
    id: int
    peer: SessionPeerInfo
    last_message_preview: Optional[str] = None
    unread_count: int
    updated_at: datetime


class SessionsPageResponse(BaseModel):
    items: List[SessionDTO]
    page: int
    size: int
    total: int

