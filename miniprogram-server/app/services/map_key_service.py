"""
高德地图 Key 池服务

从环境变量加载多个高德地图 Key（AMAP_KEY1 ~ AMAP_KEY4），
按"最少使用"策略分配，通过 Redis 追踪每日用量，次日自动重置。

支持智能降级：前端可上报调用失败，后端临时跳过该 Key 冷却一段时间。
"""

import logging
import os
from datetime import date

from fastapi import HTTPException
from redis import asyncio as aioredis

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/2")
DEFAULT_DAILY_LIMIT = 5000  # 高德个人开发者默认 5000 次/日
DEFAULT_DEGRADE_SECONDS = 300  # Key 报错后降级冷却 5 分钟


class MapKeyPool:
    """高德地图 Key 池 — 模块级单例，启动时加载 Key 列表"""

    def __init__(self) -> None:
        self._keys: list[str] = []
        self._daily_limit: int = DEFAULT_DAILY_LIMIT
        self._degrade_seconds: int = DEFAULT_DEGRADE_SECONDS
        self._load_keys()

    # ------------------------------------------------------------------
    # 初始化
    # ------------------------------------------------------------------

    def _load_keys(self) -> None:
        """从环境变量加载 AMAP_KEY1~AMAP_KEY4"""
        for i in range(1, 5):
            key = os.getenv(f"AMAP_KEY{i}")
            if key and key not in ("YOUR_THIRD_AMAP_KEY", "YOUR_FOURTH_AMAP_KEY"):
                self._keys.append(key)

        if not self._keys:
            logger.warning("MapKeyPool: 未配置任何高德地图 Key！")

        limit_str = os.getenv("AMAP_KEY_DAILY_LIMIT")
        if limit_str:
            try:
                self._daily_limit = int(limit_str)
            except ValueError:
                logger.warning("AMAP_KEY_DAILY_LIMIT 格式错误，使用默认值 %d", DEFAULT_DAILY_LIMIT)

        degrade_str = os.getenv("AMAP_KEY_DEGRADE_SECONDS")
        if degrade_str:
            try:
                self._degrade_seconds = int(degrade_str)
            except ValueError:
                logger.warning("AMAP_KEY_DEGRADE_SECONDS 格式错误，使用默认值 %d", DEFAULT_DEGRADE_SECONDS)

        logger.info(
            "MapKeyPool 初始化完成: %d 个 Key, 每日限额 %d, 降级冷却 %ds",
            len(self._keys),
            self._daily_limit,
            self._degrade_seconds,
        )

    # ------------------------------------------------------------------
    # 公开接口
    # ------------------------------------------------------------------

    async def get_key(self) -> dict:
        """为当前请求分配一个最优 Key"""
        if not self._keys:
            raise HTTPException(status_code=503, detail="未配置高德地图 Key，请联系管理员")

        try:
            return await self._get_key_via_redis()
        except HTTPException:
            raise
        except Exception:
            logger.exception("MapKeyPool Redis 异常，降级返回首个 Key")
            return {"amap_key": self._keys[0]}

    async def degrade_key(self, key_str: str) -> bool:
        """
        前端上报某个 Key 调用失败，暂时将其降级。
        降级冷却时间由 AMAP_KEY_DEGRADE_SECONDS 控制（默认 300 秒）。
        返回 True 表示降级成功，False 表示 Key 不在池中。
        """
        idx = self._index_of(key_str)
        if idx is None:
            logger.warning("MapKeyPool: 收到未知 Key 的降级请求，已忽略")
            return False

        redis: aioredis.Redis | None = None
        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)
            degraded_key = f"amap_key:degraded:{idx}"
            await redis.set(degraded_key, "1", ex=self._degrade_seconds)
            logger.info("MapKeyPool: Key[%d] 已降级 %d 秒", idx, self._degrade_seconds)
            return True
        except Exception:
            logger.exception("MapKeyPool: 降级 Key[%d] 时 Redis 异常", idx)
            return False
        finally:
            if redis:
                await redis.close()

    # ------------------------------------------------------------------
    # Redis 分配逻辑
    # ------------------------------------------------------------------

    async def _get_key_via_redis(self) -> dict:
        today = date.today().isoformat()
        redis: aioredis.Redis | None = None

        try:
            redis = aioredis.from_url(REDIS_URL, encoding="utf8", decode_responses=True)

            # 1. 读取所有 Key 的当天用量
            usage: dict[int, int] = {}
            for idx in range(len(self._keys)):
                redis_key = self._redis_usage_key(today, idx)
                count = await redis.get(redis_key)
                usage[idx] = int(count) if count else 0

            # 2. 查询当前降级状态的 Key
            degraded = await self._get_degraded_keys(redis)

            # 3. 选出用量最少且未超限、未被降级的 Key
            best_idx = self._select_best_key(usage, degraded)
            if best_idx is None:
                raise HTTPException(status_code=503, detail="所有高德地图 Key 今日配额已用完")

            # 4. 对该 Key 递增计数 + 设 TTL（48h，防止堆积）
            redis_key = self._redis_usage_key(today, best_idx)
            await redis.incr(redis_key)
            await redis.expire(redis_key, 48 * 3600)

            logger.debug("MapKeyPool: 分配 Key[%d], 今日已用 %d 次", best_idx, usage[best_idx] + 1)
            return {"amap_key": self._keys[best_idx]}

        finally:
            if redis:
                await redis.close()

    async def _get_degraded_keys(self, redis: aioredis.Redis) -> set[int]:
        """查询当前处于降级状态的 Key 索引集合"""
        degraded: set[int] = set()
        for idx in range(len(self._keys)):
            exists = await redis.exists(f"amap_key:degraded:{idx}")
            if exists:
                degraded.add(idx)
        if degraded:
            logger.debug("MapKeyPool: 当前降级 Key: %s", degraded)
        return degraded

    def _select_best_key(self, usage: dict[int, int], degraded: set[int]) -> int | None:
        """
        从 usage 中选出已用量最少且未超限、未被降级的 Key 索引。
        如果所有 Key 都被降级，则忽略降级状态（保证可用性）。
        全部超限返回 None。
        """
        best_idx: int | None = None
        best_count: int | None = None

        all_degraded = len(degraded) >= len(self._keys)

        for idx, count in usage.items():
            if count >= self._daily_limit:
                continue
            if idx in degraded and not all_degraded:
                continue
            if best_count is None or count < best_count:
                best_count = count
                best_idx = idx

        return best_idx

    # ------------------------------------------------------------------
    # 工具
    # ------------------------------------------------------------------

    def _index_of(self, key_str: str) -> int | None:
        """根据 Key 字符串查找其在池中的索引；未找到返回 None"""
        for idx, k in enumerate(self._keys):
            if k == key_str:
                return idx
        return None

    @staticmethod
    def _redis_usage_key(today_str: str, idx: int) -> str:
        """生成用量 Redis key，格式: amap_key:daily:2026-08-10:0"""
        return f"amap_key:daily:{today_str}:{idx}"
