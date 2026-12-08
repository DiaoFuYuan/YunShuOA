from fastapi import APIRouter, Depends
from pydantic import BaseModel

from ..services.auth_service import get_current_user
from ..services.map_key_service import MapKeyPool
from ..models.user import User

router = APIRouter(prefix="/config", tags=["config"])

# 模块级单例：启动时加载 Key 池，整个进程生命周期复用
map_key_pool = MapKeyPool()


class MapKeyReport(BaseModel):
    """前端上报 Key 调用失败时的请求体"""
    key: str


@router.get("/map-key")
async def get_map_key(current_user: User = Depends(get_current_user)):
    """
    获取高德地图 API Key（从 Key 池按最少使用策略分配，自动跳过降级 Key）
    """
    return await map_key_pool.get_key()


@router.post("/map-key/report")
async def report_map_key_error(
    body: MapKeyReport,
    current_user: User = Depends(get_current_user),
):
    """
    前端上报高德地图 Key 调用失败，后端临时降级该 Key。
    降级冷却时间由 AMAP_KEY_DEGRADE_SECONDS 控制（默认 300 秒）。
    """
    await map_key_pool.degrade_key(body.key)
    return {"ok": True}
