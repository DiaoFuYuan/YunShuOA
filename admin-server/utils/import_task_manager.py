"""
导入任务管理器

管理异步导入任务的生命周期，提供进度查询能力。
任务完成后保留 5 分钟，之后自动清理。

⚠️ 多进程改造（2026-12-05）：
    Dash 后端改为 uvicorn 多 worker 后，任务在 worker A 创建/执行，
    而前端轮询 `GET /importProgress/{task_id}` 可能落到 worker B。
    旧实现是**进程内字典**，worker B 查不到 → 前端永远「任务不存在」。
    现改为 Redis 为准、内存为兜底：
      · 创建 / 完成 / 失败 / 定期进度刷新 都写入 Redis
      · 读取优先 Redis，Redis 不可用时退回本进程字典（降级，仍可单进程运行）
"""
import asyncio
import json
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, Optional

from utils.log_util import logger

REDIS_KEY_PREFIX = 'dash:import_task:'
REDIS_TTL_SECONDS = 3600  # 1 小时，远大于任务生命周期（完成后再保留 5 分钟）


@dataclass
class ImportTask:
    task_id: str
    status: str = 'processing'  # 'processing' | 'completed' | 'failed'
    total: int = 0
    processed: int = 0
    success: int = 0
    skipped: int = 0
    file_name: str = ''
    message: str = ''
    created_at: float = field(default_factory=time.time)
    finished_at: Optional[float] = None
    error_detail: str = ''

    def to_dict(self) -> dict:
        return {
            'task_id': self.task_id,
            'status': self.status,
            'total': self.total,
            'processed': self.processed,
            'success': self.success,
            'skipped': self.skipped,
            'file_name': self.file_name,
            'message': self.message,
        }

    def to_json(self) -> str:
        """完整快照（含时间戳），用于跨进程传递。"""
        return json.dumps(asdict(self), ensure_ascii=False)

    @classmethod
    def from_json(cls, raw: str) -> Optional['ImportTask']:
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            return None
        if not isinstance(data, dict) or not data.get('task_id'):
            return None
        known = {f for f in cls.__dataclass_fields__}
        return cls(**{k: v for k, v in data.items() if k in known})


class ImportTaskManager:
    """导入任务管理器（单例；Redis 为权威存储，内存字典兜底）"""

    _instance: Optional['ImportTaskManager'] = None
    _tasks: dict[str, ImportTask] = {}
    _cleanup_task: Optional[asyncio.Task] = None
    _redis: Any = None
    _redis_failed = False
    _lock = threading.Lock()
    TTL_SECONDS = 300  # 完成后保留 5 分钟
    CLEANUP_INTERVAL = 60  # 每分钟清理一次

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    # ──────────────────────── Redis 支持 ────────────────────────

    def _client(self):
        """懒创建同步 Redis 客户端；不可用时返回 None（降级到内存）。"""
        if self._redis is not None:
            return self._redis
        if self._redis_failed:
            return None
        try:
            import redis as redis_sync

            from config.env import RedisConfig

            client = redis_sync.Redis(
                host=RedisConfig.redis_host,
                port=RedisConfig.redis_port,
                username=RedisConfig.redis_username or None,
                password=RedisConfig.redis_password or None,
                db=RedisConfig.redis_database,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            client.ping()
            self._redis = client
            logger.info('import_task_manager 使用 Redis 作为跨进程存储')
        except Exception as exc:  # noqa: BLE001 - 降级为单进程内存
            self._redis_failed = True
            self._redis = None
            logger.warning('import_task_manager Redis 不可用，降级为进程内存储: %s', exc)
        return self._redis

    def _persist(self, task: ImportTask) -> None:
        """把任务快照写入 Redis（失败不影响主流程）。"""
        client = self._client()
        if client is None:
            return
        try:
            client.setex(f'{REDIS_KEY_PREFIX}{task.task_id}', REDIS_TTL_SECONDS, task.to_json())
        except Exception as exc:  # noqa: BLE001
            logger.warning('import_task 写入 Redis 失败 task=%s: %s', task.task_id, exc)

    # ──────────────────────── 生命周期 ────────────────────────

    def create_task(self, file_name: str = '') -> ImportTask:
        task_id = str(uuid.uuid4())[:12]
        task = ImportTask(task_id=task_id, file_name=file_name)
        with self._lock:
            self._tasks[task_id] = task
        self._persist(task)
        self._ensure_cleanup()
        return task

    def get_task(self, task_id: str) -> Optional[ImportTask]:
        """优先从 Redis 读取（跨 worker 可见），否则回退内存。"""
        client = self._client()
        if client is not None:
            try:
                raw = client.get(f'{REDIS_KEY_PREFIX}{task_id}')
                if raw:
                    task = ImportTask.from_json(raw)
                    if task is not None:
                        return task
            except Exception as exc:  # noqa: BLE001
                logger.warning('import_task 读取 Redis 失败 task=%s: %s', task_id, exc)
        return self._tasks.get(task_id)

    def sync_task(self, task: ImportTask) -> None:
        """把内存中的实时进度刷到 Redis（供其他 worker 查询）。

        后台导入协程每秒调用一次，因此跨进程查询最多滞后 1 秒。
        """
        self._persist(task)

    def complete_task(self, task_id: str, success: int, skipped: int, message: str):
        task = self._tasks.get(task_id)
        if task is None:
            task = self.get_task(task_id)
        if task:
            task.status = 'completed'
            task.success = success
            task.skipped = skipped
            task.processed = task.total
            task.message = message
            task.finished_at = time.time()
            with self._lock:
                self._tasks[task_id] = task
            self._persist(task)

    def fail_task(self, task_id: str, error: str):
        task = self._tasks.get(task_id)
        if task is None:
            task = self.get_task(task_id)
        if task:
            task.status = 'failed'
            task.error_detail = error
            task.message = error
            task.finished_at = time.time()
            with self._lock:
                self._tasks[task_id] = task
            self._persist(task)

    # ──────────────────────── 清理 ────────────────────────

    def _ensure_cleanup(self):
        if self._cleanup_task is not None and not self._cleanup_task.done():
            return
        # 无运行中的事件循环（同步上下文创建任务）时不要造 coroutine，
        # 否则会留下「never awaited」告警；内存回收交给 Redis TTL 兜底。
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            self._cleanup_task = None
            return
        self._cleanup_task = asyncio.create_task(self._cleanup_loop())

    async def _cleanup_loop(self):
        while True:
            await asyncio.sleep(self.CLEANUP_INTERVAL)
            now = time.time()
            with self._lock:
                expired = [
                    tid for tid, t in self._tasks.items()
                    if t.finished_at and (now - t.finished_at) > self.TTL_SECONDS
                ]
                for tid in expired:
                    del self._tasks[tid]
                empty = not self._tasks
            if empty:
                break
        self._cleanup_task = None


# 全局单例
import_task_manager = ImportTaskManager()
