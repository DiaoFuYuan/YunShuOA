"""
测试配置和共享 fixtures

使用 fakeredis 模拟 Redis，无需真实 Redis 服务。
"""
import sys
import os

# 确保 backend 目录在 sys.path 中
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# 测试环境：禁用 Lua 强制要求（fakeredis 不支持 EVAL）
import config.security_config
config.security_config.REDIS_REQUIRE_LUA = False

import pytest
import pytest_asyncio
import fakeredis.aioredis


@pytest_asyncio.fixture
async def fake_redis():
    """创建 fakeredis 异步客户端"""
    redis = fakeredis.aioredis.FakeRedis(decode_responses=True)
    yield redis
    await redis.aclose()


@pytest.fixture
def sample_challenge_data():
    """示例挑战数据（模拟 Redis 中存储的格式）"""
    return {
        'challenge_id': 'abc123def4567890abc123def4567890',
        'prompt': ['云', '枢', '澜'],
        'correct_points': [
            {'x': 0.25, 'y': 0.33, 'order': 1, 'char': '云'},
            {'x': 0.75, 'y': 0.35, 'order': 2, 'char': '枢'},
            {'x': 0.50, 'y': 0.78, 'order': 3, 'char': '澜'},
        ],
        'char_count': 3,
        'created_at': 1700000000,
        'attempts': 0,
        'image_width': 400,
        'image_height': 200,
    }


@pytest.fixture
def correct_points():
    """正确的点击坐标"""
    return [
        {'x': 0.25, 'y': 0.33, 'order': 1},
        {'x': 0.75, 'y': 0.35, 'order': 2},
        {'x': 0.50, 'y': 0.78, 'order': 3},
    ]


@pytest.fixture
def wrong_order_points():
    """顺序错误的点击坐标"""
    return [
        {'x': 0.75, 'y': 0.35, 'order': 1},
        {'x': 0.25, 'y': 0.33, 'order': 2},
        {'x': 0.50, 'y': 0.78, 'order': 3},
    ]


@pytest.fixture
def wrong_position_points():
    """位置偏差过大的点击坐标"""
    return [
        {'x': 0.25, 'y': 0.33, 'order': 1},
        {'x': 0.75, 'y': 0.35, 'order': 2},
        {'x': 0.10, 'y': 0.10, 'order': 3},  # 偏离太远
    ]


@pytest.fixture
def too_few_points():
    """点数不足的坐标"""
    return [
        {'x': 0.25, 'y': 0.33, 'order': 1},
    ]
