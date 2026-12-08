from __future__ import annotations

import os
import time
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from redis import asyncio as aioredis
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from ..core.security import check_rate_limit
from ..models.chat_message import ChatMessage
from ..models.chat_operation_log import ChatOperationLog
from ..models.chat_session import ChatSession
from ..models.user import User
from ..services.session_service import (
    bump_session_on_new_message,
    get_or_create_session,
    invalidate_recent_sessions_cache,
    reset_unread,
)
from ..services.websocket_service import ws_service


LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"

try:
    APP_ZONE = ZoneInfo(os.getenv("APP_TIMEZONE") or "Asia/Shanghai")
except Exception:
    APP_ZONE = ZoneInfo("Asia/Shanghai")


def _to_app_timezone(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(APP_ZONE)


def _to_utc_naive(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=APP_ZONE)
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def ensure_local_redis_url(url: str) -> str:
    try:
        parsed = urlparse(url)
        host = parsed.hostname
    except Exception:
        return LOCAL_REDIS_FALLBACK_URL
    if host in {"localhost", "127.0.0.1", "::1"}:
        return url
    return LOCAL_REDIS_FALLBACK_URL


class SensitiveWordFilter:
    def __init__(self) -> None:
        raw = os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL
        self.redis_url = ensure_local_redis_url(raw)
        self._cache_words: List[str] = []
        self._cache_at: float = 0.0
        self._cache_ttl_seconds = 60.0

    async def load_words(self) -> List[str]:
        now = time.time()
        if self._cache_words and (now - self._cache_at) < self._cache_ttl_seconds:
            return self._cache_words

        words: List[str] = []
        raw_env = (os.getenv("SENSITIVE_WORDS") or "").strip()
        if raw_env:
            words.extend([w.strip() for w in raw_env.split(",") if w.strip()])

        redis = None
        try:
            redis = aioredis.from_url(
                self.redis_url, encoding="utf8", decode_responses=True
            )
            await redis.ping()
            members = await redis.smembers("wxapp:sensitive_words")
            if members:
                words.extend([str(x).strip() for x in members if str(x).strip()])
        except Exception:
            pass
        finally:
            if redis:
                try:
                    await redis.close()
                except Exception:
                    pass

        normalized: List[str] = []
        seen = set()
        for w in words:
            lw = w.lower()
            if lw and lw not in seen:
                seen.add(lw)
                normalized.append(w)

        self._cache_words = normalized
        self._cache_at = now
        return normalized

    async def check(self, content: str) -> Tuple[bool, Optional[str]]:
        words = await self.load_words()
        text = (content or "").lower()
        for w in words:
            if w.lower() in text:
                return True, w
        return False, None


sensitive_filter = SensitiveWordFilter()


def _preview(text: str | None) -> str | None:
    if not text:
        return None
    normalized = " ".join(str(text).split())
    if not normalized:
        return None
    return normalized[:200]


def _message_content_for_viewer(msg: ChatMessage, viewer_id: int) -> str:
    if msg.is_revoked:
        return "[消息已撤回]"
    if viewer_id == msg.receiver_id and not msg.receiver_visible:
        return msg.masked_content or "[内容涉及敏感信息，已屏蔽]"
    return msg.content


async def send_message(db: Session, sender: User, to_user_id: int, content: str) -> dict:
    if int(to_user_id) <= 0:
        raise HTTPException(status_code=400, detail="Invalid receiver")
    if int(sender.id) == int(to_user_id):
        raise HTTPException(status_code=400, detail="Cannot send to yourself")

    normalized = (content or "").strip()
    if not normalized:
        raise HTTPException(status_code=400, detail="Message content is empty")

    await check_rate_limit("chat_send", str(sender.id), limit=30, window=10)

    receiver = (
        db.query(User)
        .filter(User.id == int(to_user_id), User.del_flag == "0")
        .first()
    )
    if not receiver:
        raise HTTPException(status_code=404, detail="Receiver not found")

    is_sensitive, _ = await sensitive_filter.check(normalized)
    receiver_visible = not is_sensitive
    masked_content = None
    if is_sensitive:
        masked_content = "[内容涉及敏感信息，已屏蔽]"

    now = datetime.utcnow()

    try:
        sender_session = get_or_create_session(db, int(sender.id), int(receiver.id))
        receiver_session = get_or_create_session(db, int(receiver.id), int(sender.id))

        message = ChatMessage(
            conversation_id=sender_session.conversation_id,
            sender_id=int(sender.id),
            receiver_id=int(receiver.id),
            content=normalized,
            masked_content=masked_content,
            is_sensitive=bool(is_sensitive),
            receiver_visible=bool(receiver_visible),
            is_read=False,
            created_at=now,
        )
        db.add(message)
        db.flush()

        sender_preview = _preview(normalized)
        receiver_preview = _preview(masked_content if not receiver_visible else normalized)

        bump_session_on_new_message(
            db,
            sender_session,
            message_id=int(message.id),
            last_message_preview=sender_preview,
            unread_delta=0,
        )
        bump_session_on_new_message(
            db,
            receiver_session,
            message_id=int(message.id),
            last_message_preview=receiver_preview,
            unread_delta=1,
        )

        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Message send failed")

    try:
        await invalidate_recent_sessions_cache(int(sender.id))
        await invalidate_recent_sessions_cache(int(receiver.id))
    except Exception:
        pass

    payload_sender = {
        "type": "chat_message",
        "data": {
            "id": int(message.id),
            "session_id": int(sender_session.id),
            "from_user_id": int(sender.id),
            "to_user_id": int(receiver.id),
            "content": _message_content_for_viewer(message, int(sender.id)),
            "is_sensitive": bool(message.is_sensitive),
            "receiver_visible": bool(message.receiver_visible),
            "is_revoked": bool(message.is_revoked),
            "is_read": bool(message.is_read),
            "created_at": _to_app_timezone(message.created_at).isoformat(),
        },
    }
    payload_receiver = {
        "type": "chat_message",
        "data": {
            "id": int(message.id),
            "session_id": int(receiver_session.id),
            "from_user_id": int(sender.id),
            "to_user_id": int(receiver.id),
            "content": _message_content_for_viewer(message, int(receiver.id)),
            "is_sensitive": bool(message.is_sensitive),
            "receiver_visible": bool(message.receiver_visible),
            "is_revoked": bool(message.is_revoked),
            "is_read": bool(message.is_read),
            "created_at": _to_app_timezone(message.created_at).isoformat(),
        },
    }

    try:
        await ws_service.push_to_user(int(sender.id), payload_sender)
        await ws_service.push_to_user(int(receiver.id), payload_receiver)
    except Exception:
        pass

    return payload_sender["data"]


def _resolve_session_for_list(
    db: Session, user_id: int, session_id: int | None, peer_id: int | None
) -> Tuple[Optional[ChatSession], Optional[int]]:
    session: Optional[ChatSession] = None
    resolved_peer_id: Optional[int] = None

    if session_id is not None:
        session = (
            db.query(ChatSession)
            .filter(
                ChatSession.id == int(session_id),
                ChatSession.user_id == int(user_id),
                ChatSession.del_flag == "0",
            )
            .first()
        )
        if session:
            resolved_peer_id = int(session.peer_id)
        return session, resolved_peer_id

    if peer_id is not None:
        resolved_peer_id = int(peer_id)
        session = (
            db.query(ChatSession)
            .filter(
                ChatSession.user_id == int(user_id),
                ChatSession.peer_id == int(resolved_peer_id),
                ChatSession.del_flag == "0",
            )
            .first()
        )
        return session, resolved_peer_id

    return None, None


async def list_messages(
    db: Session,
    viewer: User,
    session_id: int | None,
    peer_id: int | None,
    page: int,
    size: int,
    start_time: datetime | None,
    end_time: datetime | None,
) -> dict:
    page = max(1, int(page or 1))
    size = min(100, max(1, int(size or 20)))

    session, resolved_peer_id = _resolve_session_for_list(
        db, int(viewer.id), session_id, peer_id
    )
    if not session:
        return {"items": [], "page": page, "size": size, "total": 0}

    filters = [ChatMessage.conversation_id == int(session.conversation_id)]
    if start_time:
        filters.append(ChatMessage.created_at >= _to_utc_naive(start_time))
    if end_time:
        filters.append(ChatMessage.created_at <= _to_utc_naive(end_time))

    user_id = int(viewer.id)
    visible_filter = or_(
        and_(ChatMessage.sender_id == user_id, ChatMessage.sender_deleted.is_(False)),
        and_(
            ChatMessage.receiver_id == user_id, ChatMessage.receiver_deleted.is_(False)
        ),
    )
    filters.append(visible_filter)

    base_q = db.query(ChatMessage).filter(*filters)
    total = int(base_q.count())

    rows: List[ChatMessage] = (
        base_q.order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )

    now = datetime.utcnow()
    try:
        unread_q = db.query(ChatMessage).filter(
            ChatMessage.conversation_id == int(session.conversation_id),
            ChatMessage.receiver_id == user_id,
            ChatMessage.is_read.is_(False),
            ChatMessage.is_revoked.is_(False),
        )
        unread_ids = [int(x[0]) for x in unread_q.with_entities(ChatMessage.id).all()]
        if unread_ids:
            (
                db.query(ChatMessage)
                .filter(ChatMessage.id.in_(unread_ids))
                .update(
                    {"is_read": True, "read_at": now},
                    synchronize_session=False,
                )
            )
            reset_unread(db, session)
            db.commit()
    except Exception:
        db.rollback()

    items = [
        {
            "id": int(m.id),
            "session_id": int(session.id),
            "from_user_id": int(m.sender_id),
            "to_user_id": int(m.receiver_id),
            "content": _message_content_for_viewer(m, user_id),
            "is_sensitive": bool(m.is_sensitive),
            "receiver_visible": bool(m.receiver_visible),
            "is_revoked": bool(m.is_revoked),
            "is_read": bool(m.is_read),
            "created_at": _to_app_timezone(m.created_at),
        }
        for m in rows
    ]

    return {"items": items, "page": page, "size": size, "total": total}


async def revoke_message(db: Session, sender: User, message_id: int, reason: str | None) -> None:
    now = datetime.utcnow()
    msg = (
        db.query(ChatMessage)
        .filter(ChatMessage.id == int(message_id), ChatMessage.sender_id == int(sender.id))
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.is_revoked:
        return
    if msg.created_at < (now - timedelta(minutes=2)):
        raise HTTPException(status_code=400, detail="Revoke window expired")

    try:
        msg.is_revoked = True
        msg.revoked_at = now
        db.add(msg)
        db.add(
            ChatOperationLog(
                message_id=int(msg.id),
                operator_id=int(sender.id),
                action="revoke",
                detail=(reason or "").strip() or None,
            )
        )

        (
            db.query(ChatSession)
            .filter(ChatSession.conversation_id == int(msg.conversation_id), ChatSession.last_message_id == int(msg.id))
            .update({"last_message_preview": "[消息已撤回]"}, synchronize_session=False)
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Message revoke failed")

    payload = {
        "type": "chat_message_revoked",
        "data": {"id": int(msg.id), "revoked_at": _to_app_timezone(now).isoformat()},
    }
    try:
        await ws_service.push_to_user(int(sender.id), payload)
        await ws_service.push_to_user(int(msg.receiver_id), payload)
    except Exception:
        pass


async def soft_delete_message(db: Session, operator: User, message_id: int) -> None:
    msg = db.query(ChatMessage).filter(ChatMessage.id == int(message_id)).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    user_id = int(operator.id)
    if user_id != int(msg.sender_id) and user_id != int(msg.receiver_id):
        raise HTTPException(status_code=403, detail="No permission")

    try:
        if user_id == int(msg.sender_id):
            msg.sender_deleted = True
        if user_id == int(msg.receiver_id):
            msg.receiver_deleted = True
        db.add(msg)
        db.add(
            ChatOperationLog(
                message_id=int(msg.id),
                operator_id=user_id,
                action="delete",
                detail=None,
            )
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Message delete failed")
