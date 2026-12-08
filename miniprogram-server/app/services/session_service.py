from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from redis import asyncio as aioredis
from sqlalchemy.orm import Session, aliased

from ..models.chat_conversation import ChatConversation
from ..models.chat_session import ChatSession
from ..models.user import User


LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"

try:
    APP_ZONE = ZoneInfo(os.getenv("APP_TIMEZONE") or "Asia/Shanghai")
except Exception:
    APP_ZONE = ZoneInfo("Asia/Shanghai")


def _to_app_timezone(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(APP_ZONE)


def ensure_local_redis_url(url: str) -> str:
    try:
        parsed = urlparse(url)
        host = parsed.hostname
    except Exception:
        return LOCAL_REDIS_FALLBACK_URL
    if host in {"localhost", "127.0.0.1", "::1"}:
        return url
    return LOCAL_REDIS_FALLBACK_URL


REDIS_URL = ensure_local_redis_url(os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL)
SESSION_CACHE_TTL_SECONDS = int(os.getenv("CHAT_SESSION_CACHE_TTL_SECONDS") or 30)


def _normalize_pair(user_id: int, peer_id: int) -> tuple[int, int]:
    if user_id <= peer_id:
        return user_id, peer_id
    return peer_id, user_id


def get_or_create_conversation(db: Session, user_id: int, peer_id: int) -> ChatConversation:
    a_id, b_id = _normalize_pair(user_id, peer_id)
    conversation = (
        db.query(ChatConversation)
        .filter(ChatConversation.user_a_id == a_id, ChatConversation.user_b_id == b_id)
        .first()
    )
    if conversation:
        return conversation
    conversation = ChatConversation(user_a_id=a_id, user_b_id=b_id)
    db.add(conversation)
    db.flush()
    return conversation


def get_or_create_session(db: Session, user_id: int, peer_id: int) -> ChatSession:
    conversation = get_or_create_conversation(db, user_id, peer_id)
    session = (
        db.query(ChatSession)
        .filter(ChatSession.user_id == user_id, ChatSession.peer_id == peer_id)
        .first()
    )
    if session:
        if session.del_flag != "0":
            session.del_flag = "0"
            session.unread_count = 0
            session.updated_at = datetime.utcnow()
        if session.conversation_id != conversation.id:
            session.conversation_id = conversation.id
        return session
    session = ChatSession(
        user_id=user_id,
        peer_id=peer_id,
        conversation_id=conversation.id,
        del_flag="0",
        unread_count=0,
    )
    db.add(session)
    db.flush()
    return session


def bump_session_on_new_message(
    db: Session,
    session: ChatSession,
    message_id: int,
    last_message_preview: str | None,
    unread_delta: int,
) -> None:
    session.last_message_id = message_id
    session.last_message_preview = last_message_preview
    session.unread_count = max(0, int(session.unread_count or 0) + int(unread_delta))
    session.updated_at = datetime.utcnow()
    session.del_flag = "0"
    db.add(session)


def reset_unread(db: Session, session: ChatSession) -> None:
    if int(session.unread_count or 0) != 0:
        session.unread_count = 0
        session.updated_at = datetime.utcnow()
        db.add(session)


def soft_delete_session(db: Session, user_id: int, session_id: int) -> None:
    session = (
        db.query(ChatSession)
        .filter(
            ChatSession.id == int(session_id),
            ChatSession.user_id == int(user_id),
            ChatSession.del_flag == "0",
        )
        .first()
    )
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    session.del_flag = "1"
    session.unread_count = 0
    session.updated_at = datetime.utcnow()
    db.add(session)


async def invalidate_recent_sessions_cache(user_id: int) -> None:
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        await redis.delete(f"wxapp:chat:sessions:recent20:{int(user_id)}")
    except Exception:
        return
    finally:
        if redis:
            try:
                await redis.close()
            except Exception:
                pass


async def list_sessions(
    db: Session, user_id: int, page: int = 1, size: int = 20
) -> Dict[str, Any]:
    page = max(1, int(page or 1))
    size = min(100, max(1, int(size or 20)))

    if page == 1 and size <= 20:
        cached = await _get_cached_recent_sessions(user_id)
        if cached is not None:
            total = cached.get("total")
            items = cached.get("items") or []
            return {
                "items": items[:size],
                "page": page,
                "size": size,
                "total": int(total or 0),
            }

    peer = aliased(User)
    q = (
        db.query(ChatSession, peer)
        .join(peer, ChatSession.peer_id == peer.id)
        .filter(
            ChatSession.user_id == int(user_id),
            ChatSession.del_flag == "0",
            peer.del_flag == "0",
        )
    )
    total = int(q.count())
    rows = (
        q.order_by(ChatSession.updated_at.desc(), ChatSession.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    items: List[Dict[str, Any]] = [
        {
            "id": int(session.id),
            "peer": {
                "user_id": int(peer_user.id),
                "nickname": peer_user.nickname,
                "avatar_url": peer_user.avatar_url,
            },
            "last_message_preview": session.last_message_preview,
            "unread_count": int(session.unread_count or 0),
            "updated_at": _to_app_timezone(session.updated_at),
        }
        for session, peer_user in rows
    ]

    if page == 1 and size <= 20:
        await _set_cached_recent_sessions(user_id, {"items": items, "total": total})

    return {"items": items, "page": page, "size": size, "total": total}


async def _get_cached_recent_sessions(user_id: int) -> Optional[Dict[str, Any]]:
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        raw = await redis.get(f"wxapp:chat:sessions:recent20:{int(user_id)}")
        if not raw:
            return None
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            return None
        items = payload.get("items")
        if not isinstance(items, list):
            return None
        for item in items:
            if isinstance(item, dict) and isinstance(item.get("updated_at"), str):
                try:
                    parsed = datetime.fromisoformat(item["updated_at"])
                    item["updated_at"] = _to_app_timezone(parsed)
                except Exception:
                    item["updated_at"] = _to_app_timezone(datetime.utcnow())
        return payload
    except Exception:
        return None
    finally:
        if redis:
            try:
                await redis.close()
            except Exception:
                pass


async def _set_cached_recent_sessions(user_id: int, data: Dict[str, Any]) -> None:
    redis = None
    try:
        redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
        items = data.get("items") or []
        normalized = []
        for item in items[:20]:
            if not isinstance(item, dict):
                continue
            copied = dict(item)
            if isinstance(copied.get("updated_at"), datetime):
                copied["updated_at"] = copied["updated_at"].isoformat()
            normalized.append(copied)
        payload = {"items": normalized, "total": int(data.get("total") or 0)}
        await redis.set(
            f"wxapp:chat:sessions:recent20:{int(user_id)}",
            json.dumps(payload, ensure_ascii=False),
            ex=SESSION_CACHE_TTL_SECONDS,
        )
    except Exception:
        return
    finally:
        if redis:
            try:
                await redis.close()
            except Exception:
                pass
