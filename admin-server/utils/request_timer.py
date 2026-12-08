"""
请求计时工具 —— 用于拆分记录每个请求的各阶段耗时，便于排查性能瓶颈。

用法（在 Controller 中）:
    timer = RequestTimer()
    timer.mark("auth")          # 认证完成
    timer.mark("count_query")   # COUNT 查询完成
    timer.mark("list_query")    # 列表查询完成
    timer.mark("serialize")     # 序列化完成

    response = JSONResponse(...)
    response.headers["Server-Timing"] = timer.build_server_timing()
    response.headers["X-Request-ID"] = timer.request_id
    return response
"""

import time
import uuid
from typing import Dict


class RequestTimer:
    """请求级别计时器，记录各阶段毫秒耗时"""

    def __init__(self, request_id: str | None = None):
        self.request_id = request_id or str(uuid.uuid4())[:12]
        self._start = time.monotonic()
        self._marks: Dict[str, float] = {}  # name -> elapsed_ms

    def mark(self, name: str) -> float:
        """记录一个计时点，返回该阶段的累计毫秒数"""
        elapsed = (time.monotonic() - self._start) * 1000
        self._marks[name] = elapsed
        return elapsed

    @property
    def total_ms(self) -> float:
        return (time.monotonic() - self._start) * 1000

    def build_server_timing(self) -> str:
        """
        构建 Server-Timing 响应头值。
        示例输出: "pool;dur=2, count;dur=5, query;dur=18, serialize;dur=3, total;dur=35"
        """
        parts = []
        for name, ms in self._marks.items():
            parts.append(f"{name};dur={ms:.0f}")
        parts.append(f"total;dur={self.total_ms:.0f}")
        return ", ".join(parts)

    def log_summary(self, logger, row_count: int = 0):
        """输出一行摘要日志"""
        parts = [f"{k}={v:.0f}ms" for k, v in self._marks.items()]
        parts.append(f"total={self.total_ms:.0f}ms")
        parts.append(f"rows={row_count}")
        logger.info(
            f"[ReqTimer {self.request_id}] {', '.join(parts)}"
        )
