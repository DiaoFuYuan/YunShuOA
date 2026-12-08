"""
市场（SC）模块共享工具
"""
from __future__ import annotations

import logging
import os

import redis as sync_redis

logger = logging.getLogger(__name__)

# ── Redis 配置（与 Dash 管理后台共享同一 Redis） ──
_REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/2")
_DASH_WIFI_CACHE_PREFIX = "sc_wifi:list:v1"


def clear_dash_wifi_cache() -> None:
    """清除 Dash 管理后台的 WiFi 数据列表 Redis 缓存

    当 Functions_web 侧更新了 sc_wifi_data.task_status 后，
    Dash 的 Redis 缓存可能还保留旧数据。此函数扫描并删除所有
    sc_wifi:list:v1:* 前缀的缓存键。
    """
    try:
        r = sync_redis.from_url(_REDIS_URL, socket_connect_timeout=2, socket_timeout=2)
        cursor = 0
        deleted = 0
        while True:
            cursor, keys = r.scan(cursor, match=f"{_DASH_WIFI_CACHE_PREFIX}:*", count=100)
            if keys:
                r.delete(*keys)
                deleted += len(keys)
            if cursor == 0:
                break
        if deleted:
            logger.info("clear_dash_wifi_cache: deleted %d keys (prefix=%s)", deleted, _DASH_WIFI_CACHE_PREFIX)
    except Exception:
        logger.warning("clear_dash_wifi_cache: Redis 连接失败，跳过缓存清理", exc_info=True)
    finally:
        try:
            r.close()
        except Exception:
            pass
