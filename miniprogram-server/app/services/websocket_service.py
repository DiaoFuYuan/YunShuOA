from __future__ import annotations

import asyncio
import json
import os
import secrets
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from fastapi import WebSocket
from redis import asyncio as aioredis


LOCAL_REDIS_FALLBACK_URL = "redis://127.0.0.1:6379/2"


def ensure_local_redis_url(url: str) -> str:
    try:
        parsed = urlparse(url)
        host = parsed.hostname
    except Exception:
        return LOCAL_REDIS_FALLBACK_URL
    if host in {"localhost", "127.0.0.1", "::1"}:
        return url
    return LOCAL_REDIS_FALLBACK_URL


class WebSocketService:
    def __init__(self) -> None:
        raw = os.getenv("REDIS_URL") or LOCAL_REDIS_FALLBACK_URL
        self.redis_url = ensure_local_redis_url(raw)
        self.instance_id = os.getenv("INSTANCE_ID") or secrets.token_hex(8)
        self._redis: Optional[aioredis.Redis] = None
        self._subscriber_task: Optional[asyncio.Task] = None
        self._connections: Dict[int, WebSocket] = {}
        self._lock = asyncio.Lock()

    async def startup(self) -> None:
        if self._redis:
            return
        try:
            self._redis = aioredis.from_url(
                self.redis_url, encoding="utf8", decode_responses=True
            )
            await self._redis.ping()
        except Exception:
            self._redis = None
            return
        self._subscriber_task = asyncio.create_task(self._subscriber_loop())

    async def shutdown(self) -> None:
        if self._subscriber_task:
            self._subscriber_task.cancel()
            self._subscriber_task = None
        if self._redis:
            try:
                await self._redis.close()
            except Exception:
                pass
            self._redis = None

    async def connect(self, user_id: int, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections[user_id] = websocket
        await self._set_online(user_id)
        await self._drain_offline(user_id, websocket)

    async def disconnect(self, user_id: int) -> None:
        async with self._lock:
            self._connections.pop(user_id, None)
        await self._clear_online(user_id)

    async def heartbeat_loop(self, user_id: int, websocket: WebSocket) -> None:
        while True:
            await asyncio.sleep(25)
            await self._set_online(user_id)
            await websocket.send_text(json.dumps({"type": "ping"}))

    async def push_to_user(self, user_id: int, payload: Dict[str, Any]) -> None:
        websocket = None
        async with self._lock:
            websocket = self._connections.get(user_id)
        if websocket:
            try:
                await websocket.send_json(payload)
                return
            except Exception:
                await self.disconnect(user_id)

        instance_id = await self._get_online_instance(user_id)
        if instance_id and instance_id != self.instance_id:
            await self._publish_to_instance(instance_id, {"user_id": user_id, "payload": payload})
            return

        await self._push_offline(user_id, payload)

    async def _set_online(self, user_id: int) -> None:
        if not self._redis:
            return
        try:
            await self._redis.set(f"ws:online:{user_id}", self.instance_id, ex=60)
        except Exception:
            return

    async def _clear_online(self, user_id: int) -> None:
        if not self._redis:
            return
        try:
            await self._redis.delete(f"ws:online:{user_id}")
        except Exception:
            return

    async def _get_online_instance(self, user_id: int) -> Optional[str]:
        if not self._redis:
            return None
        try:
            return await self._redis.get(f"ws:online:{user_id}")
        except Exception:
            return None

    async def _publish_to_instance(self, instance_id: str, data: Dict[str, Any]) -> None:
        if not self._redis:
            return
        try:
            await self._redis.publish(f"ws:push:{instance_id}", json.dumps(data, ensure_ascii=False))
        except Exception:
            return

    async def _push_offline(self, user_id: int, payload: Dict[str, Any]) -> None:
        if not self._redis:
            return
        key = f"ws:offline:{user_id}"
        try:
            await self._redis.rpush(key, json.dumps(payload, ensure_ascii=False))
            await self._redis.ltrim(key, -500, -1)
            await self._redis.expire(key, 7 * 24 * 3600)
        except Exception:
            return

    async def _drain_offline(self, user_id: int, websocket: WebSocket) -> None:
        if not self._redis:
            return
        key = f"ws:offline:{user_id}"
        try:
            items = await self._redis.lrange(key, 0, -1)
            if items:
                await self._redis.delete(key)
            for raw in items or []:
                try:
                    await websocket.send_text(raw)
                except Exception:
                    break
        except Exception:
            return

    async def _subscriber_loop(self) -> None:
        if not self._redis:
            return
        pubsub = self._redis.pubsub()
        channel = f"ws:push:{self.instance_id}"
        await pubsub.subscribe(channel)
        try:
            async for message in pubsub.listen():
                if not isinstance(message, dict):
                    continue
                if message.get("type") != "message":
                    continue
                data_raw = message.get("data")
                if not data_raw:
                    continue
                try:
                    data = json.loads(data_raw)
                    user_id = int(data.get("user_id"))
                    payload = data.get("payload")
                    if not isinstance(payload, dict):
                        continue
                except Exception:
                    continue

                websocket = None
                async with self._lock:
                    websocket = self._connections.get(user_id)
                if not websocket:
                    await self._push_offline(user_id, payload)
                    continue
                try:
                    await websocket.send_json(payload)
                except Exception:
                    await self.disconnect(user_id)
                    await self._push_offline(user_id, payload)
        except asyncio.CancelledError:
            return
        finally:
            try:
                await pubsub.unsubscribe(channel)
                await pubsub.close()
            except Exception:
                pass


ws_service = WebSocketService()

