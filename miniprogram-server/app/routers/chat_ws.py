import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..core.security import verify_token
from ..services.websocket_service import ws_service


router = APIRouter(tags=["chat_ws"])


def _extract_token(websocket: WebSocket) -> str | None:
    token = websocket.query_params.get("token")
    if token:
        return token
    auth = websocket.headers.get("authorization") or websocket.headers.get("Authorization")
    if not auth:
        return None
    parts = auth.split(" ", 1)
    if len(parts) != 2:
        return None
    if parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None


@router.websocket("/ws/chat")
async def ws_chat(websocket: WebSocket):
    token = _extract_token(websocket)
    if not token:
        await websocket.close(code=4401)
        return
    try:
        decoded = verify_token(token)
        user_id = int(decoded.get("sub"))
    except Exception:
        await websocket.close(code=4403)
        return

    await ws_service.connect(user_id, websocket)
    heartbeat = asyncio.create_task(ws_service.heartbeat_loop(user_id, websocket))
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "pong":
                continue
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        heartbeat.cancel()
        await ws_service.disconnect(user_id)

