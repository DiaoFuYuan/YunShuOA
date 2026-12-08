import asyncio
import json
import logging
import os
import time
from typing import Any, AsyncIterable, List

from fastapi import HTTPException

from ...core.crypto import encrypt_data
from ...core.env import load_dotenv

load_dotenv(override=True)

logger = logging.getLogger(__name__)

DEFAULT_OPENAI_MAX_TOKENS = 2000
MAX_OPENAI_MAX_TOKENS = 8192


def _sanitize_env_value(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if (
        (cleaned.startswith("`") and cleaned.endswith("`"))
        or (cleaned.startswith('"') and cleaned.endswith('"'))
        or (cleaned.startswith("'") and cleaned.endswith("'"))
    ):
        cleaned = cleaned[1:-1].strip()
    return cleaned or None


def _safe_error_summary(exc: Exception) -> str:
    summary = f"{exc.__class__.__name__}: {str(exc)}"
    env_key = os.getenv("OPENAI_API_KEY")
    if env_key:
        candidates = {env_key, (env_key or "").strip()}
        sanitized = _sanitize_env_value(env_key)
        if sanitized:
            candidates.add(sanitized)
        for candidate in candidates:
            if candidate:
                summary = summary.replace(candidate, "***")
    return summary[:800]


def _public_ai_error_message(exc: Exception) -> str:
    if isinstance(exc, HTTPException):
        detail = str(exc.detail or "").strip()
        if detail:
            return detail[:200]

    summary = _safe_error_summary(exc).lower()
    if "timeout" in summary or "timed out" in summary:
        return "AI 服务响应超时，请稍后重试"
    if (
        "401" in summary
        or "unauthorized" in summary
        or "authentication" in summary
        or "api key" in summary
    ):
        return "AI 服务鉴权失败，请联系管理员"
    if "429" in summary or "rate limit" in summary or "too many requests" in summary:
        return "AI 服务繁忙，请稍后重试"
    if "max_tokens" in summary or "max model len" in summary or "max_total_tokens" in summary:
        return "AI 服务参数配置异常，请联系管理员调整后重试"
    return "AI 服务暂时异常，请稍后重试"


def _resolve_max_tokens() -> int:
    raw_value = _sanitize_env_value(os.getenv("OPENAI_MAX_TOKENS"))
    if not raw_value:
        return DEFAULT_OPENAI_MAX_TOKENS

    try:
        parsed_value = int(raw_value)
    except ValueError:
        logger.warning(
            "Invalid OPENAI_MAX_TOKENS=%s, fallback=%s",
            raw_value,
            DEFAULT_OPENAI_MAX_TOKENS,
        )
        return DEFAULT_OPENAI_MAX_TOKENS

    if parsed_value <= 0:
        return DEFAULT_OPENAI_MAX_TOKENS

    if parsed_value > MAX_OPENAI_MAX_TOKENS:
        logger.warning(
            "OPENAI_MAX_TOKENS=%s exceeds safety limit, clamped to %s",
            parsed_value,
            MAX_OPENAI_MAX_TOKENS,
        )
        return MAX_OPENAI_MAX_TOKENS

    return parsed_value


def _coerce_text_content(value: Any) -> str | None:
    if value is None:
        return None

    if isinstance(value, str):
        return value

    if isinstance(value, list):
        parts: list[str] = []
        for item in value:
            if isinstance(item, str):
                parts.append(item)
                continue
            if isinstance(item, dict):
                text_value = item.get("text")
                if isinstance(text_value, str):
                    parts.append(text_value)
                continue
            text_value = getattr(item, "text", None)
            if isinstance(text_value, str):
                parts.append(text_value)
        return "".join(parts) or None

    text_value = getattr(value, "text", None)
    if isinstance(text_value, str):
        return text_value
    return None


def _extract_stream_chunk_content(chunk: Any) -> str | None:
    choices = getattr(chunk, "choices", None) or []
    if not choices:
        return None

    first_choice = choices[0]
    delta = getattr(first_choice, "delta", None)
    content = getattr(delta, "content", None) if delta is not None else None

    if content is None:
        message = getattr(first_choice, "message", None)
        content = getattr(message, "content", None) if message is not None else None

    return _coerce_text_content(content)


def _extract_stream_chunk_error(chunk: Any) -> str | None:
    choices = getattr(chunk, "choices", None) or []
    if not choices:
        return None

    first_choice = choices[0]
    finish_reason = (getattr(first_choice, "finish_reason", None) or "").strip().lower()
    if finish_reason != "error":
        return None

    content = _extract_stream_chunk_content(chunk)
    if content:
        return content
    return "AI 服务上游返回异常"


def _extract_response_text(response: Any) -> str:
    choices = getattr(response, "choices", None) or []
    if not choices:
        raise ValueError("AI response missing choices")

    first_choice = choices[0]
    finish_reason = (getattr(first_choice, "finish_reason", None) or "").strip().lower()
    message = getattr(first_choice, "message", None)
    content = getattr(message, "content", None) if message is not None else None
    if finish_reason == "error":
        text = _coerce_text_content(content)
        raise ValueError(text or "AI upstream returned error finish_reason")
    text = _coerce_text_content(content)
    if not text:
        raise ValueError("AI response missing content")
    return text


def get_openai_client(
    *,
    api_key: str | None = None,
    base_url: str | None = None,
    timeout_s: float | None = None,
):
    api_key = _sanitize_env_value(api_key) or _sanitize_env_value(os.getenv("OPENAI_API_KEY"))
    base_url = _sanitize_env_value(base_url) or _sanitize_env_value(os.getenv("OPENAI_BASE_URL"))
    if not api_key:
        raise HTTPException(status_code=500, detail="Missing OPENAI_API_KEY")
    try:
        from openai import OpenAI
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"OpenAI dependency unavailable: {str(e)}"
        )
    if timeout_s is None:
        timeout_s = float(os.getenv("OPENAI_TIMEOUT_SECONDS") or "600")
    return OpenAI(api_key=api_key, base_url=base_url, timeout=timeout_s)


def get_async_openai_client(
    *,
    api_key: str | None = None,
    base_url: str | None = None,
    timeout_s: float | None = None,
):
    api_key = _sanitize_env_value(api_key) or _sanitize_env_value(os.getenv("OPENAI_API_KEY"))
    base_url = _sanitize_env_value(base_url) or _sanitize_env_value(os.getenv("OPENAI_BASE_URL"))
    if not api_key:
        raise HTTPException(status_code=500, detail="Missing OPENAI_API_KEY")
    try:
        from openai import AsyncOpenAI
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"OpenAI dependency unavailable: {str(e)}"
        )
    if timeout_s is None:
        timeout_s = float(os.getenv("OPENAI_TIMEOUT_SECONDS") or "600")
    return AsyncOpenAI(api_key=api_key, base_url=base_url, timeout=timeout_s)


async def ai_chat_stream(
    client,
    messages: List[dict],
    model: str,
    should_encrypt: bool = False,
    *,
    request_id: str | None = None,
    user_id: int | None = None,
) -> AsyncIterable[str]:
    queue: asyncio.Queue = asyncio.Queue()
    stop = asyncio.Event()
    started_at = time.monotonic()

    def encode_event(obj: dict) -> str:
        if should_encrypt:
            return f"data: {json.dumps({'payload': encrypt_data(obj)})}\n\n"
        return f"data: {json.dumps(obj)}\n\n"

    async def producer():
        chunk_count = 0
        cancelled = False
        upstream_error: Exception | None = None
        upstream_create_started_at = time.monotonic()
        try:
            logger.info(
                "ai_chat_stream.upstream_start request_id=%s user_id=%s model=%s",
                request_id,
                user_id,
                model,
            )
            response = await client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=float(os.getenv("OPENAI_TEMPERATURE", "0.7")),
                max_tokens=_resolve_max_tokens(),
                stream=True,
            )
            logger.info(
                "ai_chat_stream.upstream_stream_ready request_id=%s user_id=%s model=%s cost_ms=%s",
                request_id,
                user_id,
                model,
                int((time.monotonic() - upstream_create_started_at) * 1000),
            )
            async for chunk in response:
                chunk_error = _extract_stream_chunk_error(chunk)
                if chunk_error:
                    raise ValueError(chunk_error)
                content = _extract_stream_chunk_content(chunk)
                if not content or not content.strip():
                    continue
                chunk_count += 1
                await queue.put(encode_event({"content": content}))
        except asyncio.CancelledError:
            cancelled = True
            return
        except Exception as e:
            upstream_error = e
            logger.warning(
                "ai_chat_stream.upstream_error request_id=%s user_id=%s model=%s error=%s",
                request_id,
                user_id,
                model,
                _safe_error_summary(e),
            )
        finally:
            logger.info(
                "ai_chat_stream.upstream_done request_id=%s user_id=%s model=%s chunks=%s total_ms=%s",
                request_id,
                user_id,
                model,
                chunk_count,
                int((time.monotonic() - upstream_create_started_at) * 1000),
            )
            if not cancelled:
                if upstream_error is not None:
                    await queue.put(encode_event({"error": _public_ai_error_message(upstream_error)}))
                elif chunk_count == 0:
                    await queue.put(encode_event({"error": "AI 服务未返回内容，请稍后重试"}))
            stop.set()
            await queue.put(None)

    task = asyncio.create_task(producer())
    try:
        padding = ":" + " " * 2048 + "\n\n"
        yield padding
        yield encode_event({"type": "ready", "request_id": request_id})

        first_content_sent = False
        ping_interval_s = float(os.getenv("SSE_PING_INTERVAL_SECONDS") or "15")

        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=ping_interval_s)
            except asyncio.TimeoutError:
                yield ": ping\n\n"
                continue

            if item is None:
                break

            if not first_content_sent and '"content"' in (item or ""):
                first_content_sent = True
                logger.info(
                    "ai_chat_stream.first_content_packet request_id=%s cost_ms=%s",
                    request_id,
                    int((time.monotonic() - started_at) * 1000),
                )
            yield item
    except asyncio.CancelledError:
        return
    finally:
        stop.set()
        task.cancel()
        try:
            await task
        except Exception:
            pass
        try:
            yield "data: [DONE]\n\n"
        except Exception:
            return


async def sse_selftest_stream(
    should_encrypt: bool, n: int, interval_ms: int
) -> AsyncIterable[str]:
    yield (
        f"data: {json.dumps({'type': 'start'})}\n\n"
        if not should_encrypt
        else f"data: {json.dumps({'payload': encrypt_data({'type': 'start'})})}\n\n"
    )
    for i in range(max(1, n)):
        await asyncio.sleep(max(0, interval_ms) / 1000)
        data_obj = {"type": "chunk", "index": i, "content": f"selftest-{i}"}
        if should_encrypt:
            yield f"data: {json.dumps({'payload': encrypt_data(data_obj)})}\n\n"
        else:
            yield f"data: {json.dumps(data_obj)}\n\n"
    yield "data: [DONE]\n\n"


def ai_chat(messages: List[dict], model: str, client=None) -> str:
    if client is None:
        client = get_openai_client()
    try:
        response = client.chat.completions.create(
            model=model,
            messages=messages,
            temperature=float(os.getenv("OPENAI_TEMPERATURE", "0.7")),
            max_tokens=_resolve_max_tokens(),
        )
        return _extract_response_text(response)
    except Exception as e:
        logger.warning(
            "ai_chat.request_error model=%s error=%s",
            model,
            _safe_error_summary(e),
        )
        raise HTTPException(status_code=500, detail=_public_ai_error_message(e))
