import os
import uuid

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from ..core.security import verify_token
from ..schemas.ai import ChatRequest
from ..services.ai.ai_service import ai_chat_stream, get_async_openai_client
from ..services.auth_service import parse_bearer_token

router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/chat/stream")
async def chat_stream(request: Request, payload: ChatRequest):
    # ── 功能开关（2026-11-18 暂时关闭）──────────────────────────────
    # WHY 用开关而不是注释掉路由：路由保留可避免前端收到 404 而误判为
    #      「版本不匹配 / 地址错误」；返回 503 + 明确 code 让前端能识别
    #      「功能被临时关闭」并优雅降级。
    # 恢复方式：.env 里把 ENABLE_AI_CHAT_STREAM 改为 true 后重启服务。
    if os.getenv("ENABLE_AI_CHAT_STREAM", "false").strip().lower() != "true":
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_CHAT_STREAM_DISABLED",
                "message": "AI 对话功能已暂停使用",
            },
        )

    should_encrypt = False
    request_id = uuid.uuid4().hex

    token = parse_bearer_token(request.headers.get("Authorization"))
    user_id = None
    if token:
        try:
            user_id = (verify_token(token) or {}).get("sub")
        except Exception:
            user_id = None

    model = (payload.model or "").strip() or os.getenv(
        "OPENAI_MODEL_NAME", "gpt-3.5-turbo"
    )
    messages = [
        {"role": m.role, "content": (m.content or "").strip()}
        for m in (payload.messages or [])
    ]
    messages = [m for m in messages if m["content"]]
    if not messages:
        raise HTTPException(status_code=400, detail="Missing messages")

    client = get_async_openai_client()

    headers = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform, no-store, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
        "Connection": "keep-alive",
    }
    if should_encrypt:
        headers["X-Content-Encrypted"] = "true"

    return StreamingResponse(
        ai_chat_stream(
            client,
            messages,
            model,
            should_encrypt=should_encrypt,
            request_id=request_id,
            user_id=user_id,
        ),
        headers=headers,
        media_type="text/event-stream",
    )
