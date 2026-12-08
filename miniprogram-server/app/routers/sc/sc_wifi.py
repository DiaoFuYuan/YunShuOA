'''
WiFi 任务/数据路由 —— 主要提供 GET 查询，status 更新接口提供 PATCH
'''
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ...core.database import get_biz_db
from ...services.auth_service import get_current_user
from ...schemas.sc.sc_wifi import ScWifiTasklistOut, ScWifiTasklistPageResponse, ScWifiDataOut
from ...services.sc.sc_wifi.sc_wifi_service import (
    list_sc_wifi_tasklist,
    get_sc_wifi_tasklist_detail,
    get_task_wifi_data,
    get_wifi_data_by_id,
    list_map_points,
    get_task_progress_detail,
    set_task_progress_detail,
)

router = APIRouter(
    prefix="/sc_wifi_tasklist",
    tags=["WiFi任务/数据"],
)


@router.get("/", dependencies=[Depends(get_current_user)])
def get_tasklist(
    page_num: int = Query(1, ge=1, description="页码"),
    page_size: int = Query(20, ge=1, le=100, description="每页数量"),
    task_name: str = Query(None, description="任务名称（模糊搜索）"),
    status: str = Query(None, description="任务状态"),
    service_center: str = Query(None, description="服务中心"),
    assigned_user_account: str = Query(None, description="指派人账号"),
    db: Session = Depends(get_biz_db),
):
    result = list_sc_wifi_tasklist(
        db=db,
        page_num=page_num,
        page_size=page_size,
        task_name=task_name,
        status=status,
        service_center=service_center,
        assigned_user_account=assigned_user_account,
    )
    return ScWifiTasklistPageResponse(
        rows=[ScWifiTasklistOut.model_validate(r) for r in result["rows"]],
        total=result["total"],
        page_num=result["page_num"],
        page_size=result["page_size"],
    )


# ── 地图点位数据（用户侧地图渲染用）──
@router.get("/map-points", dependencies=[Depends(get_current_user)])
def get_map_points(
    page_num: int = Query(1, ge=1, description="页码"),
    page_size: int = Query(500, ge=1, le=2000, description="每页数量"),
    city: str = Query("", description="城市"),
    district: str = Query("", description="区县"),
    db: Session = Depends(get_biz_db),
):
    """返回有经纬度的WiFi采样记录，供地图渲染"""
    result = list_map_points(
        db=db,
        page_num=page_num,
        page_size=page_size,
        city=city,
        district=district,
    )
    return {
        "code": 200,
        "msg": "success",
        "data": {
            "rows": [ScWifiDataOut.model_validate(r).model_dump(mode="json") for r in result["rows"]],
            "total": result["total"],
            "page_num": result["page_num"],
            "page_size": result["page_size"],
        },
    }


# ── 按点位ID查单条WiFi数据 ──
@router.get("/point/{data_id}", dependencies=[Depends(get_current_user)])
def get_wifi_data_point(
    data_id: int,
    db: Session = Depends(get_biz_db),
):
    row = get_wifi_data_by_id(db, data_id)
    if not row:
        return {"code": 404, "msg": "点位数据不存在", "data": None}
    return {"code": 200, "msg": "success", "data": ScWifiDataOut.model_validate(row)}

@router.get("/{task_id}", dependencies=[Depends(get_current_user)])
def get_task_detail(
    task_id: int,
    db: Session = Depends(get_biz_db),
):
    task = get_sc_wifi_tasklist_detail(db, task_id)
    if not task:
        return {"code": 404, "msg": "任务不存在", "data": None}
    return {"code": 200, "msg": "success", "data": ScWifiTasklistOut.model_validate(task)}


@router.get("/{task_id}/wifi-data", dependencies=[Depends(get_current_user)])
def get_wifi_data_by_task(
    task_id: int,
    db: Session = Depends(get_biz_db),
):
    data_records, ckxs_status_map, err = get_task_wifi_data(db, task_id)
    if err:
        return {"code": 400, "msg": err, "data": None}
    data_list = []
    for r in data_records:
        item = ScWifiDataOut.model_validate(r).model_dump()
        item["ckxs_work_order_status"] = ckxs_status_map.get(r.id)
        data_list.append(item)
    return {
        "code": 200,
        "msg": "success",
        "data": data_list,
    }


# ── 任务进度兼容路由（小程序端路径）──
# WHY: 小程序按 `PUT /sc_wifi_tasklist/{id}/progress` 调用（与管理台
# Dash-FastAPI-Admin 的同名接口对齐），而本服务文档约定路径为
# /task_progress_detail/{id}。此别名让两条路径等价，内部复用同一服务，
# 请求体契约与管理台一致（dict：point_id / visit_count / visit_status，
# 值允许字符串或数字，统一按字符串归一后入库）。
@router.get("/{task_id}/progress", dependencies=[Depends(get_current_user)])
def get_task_progress_alias(
    task_id: int,
    include_time: bool = Query(
        False, description="true 时每次触客返回 {visit_status, visit_time}，默认 false 保持状态字符串格式"
    ),
    db: Session = Depends(get_biz_db),
):
    """获取任务进度详情（触客记录）"""
    progress_detail, err = get_task_progress_detail(db, task_id, include_time=include_time)
    if err:
        return {"code": 400, "msg": err, "data": None}
    return {"code": 200, "msg": "success", "data": progress_detail}


@router.put("/{task_id}/progress", dependencies=[Depends(get_current_user)])
def update_task_progress_alias(
    task_id: int,
    progress_data: dict,
    db: Session = Depends(get_biz_db),
):
    """更新任务进度详情（追加单条触客记录，同点位多次触客累积）

    请求体：{"point_id": 点位ID, "visit_count": "第一次", "visit_status": "不在家"}
    """
    point_id = progress_data.get("point_id")
    visit_count = progress_data.get("visit_count")
    visit_status = progress_data.get("visit_status")
    if point_id in (None, "") or visit_count in (None, "") or visit_status in (None, ""):
        return {"code": 400, "msg": "缺少必要参数：point_id, visit_count, visit_status", "data": None}
    success, err = set_task_progress_detail(
        db=db,
        task_id=task_id,
        point_id=str(point_id),
        visit_count=str(visit_count),
        visit_status=str(visit_status),
    )
    if not success:
        return {"code": 400, "msg": err, "data": None}
    return {
        "code": 200,
        "msg": f"触客记录更新成功：点位{point_id} - {visit_count} - {visit_status}",
    }
