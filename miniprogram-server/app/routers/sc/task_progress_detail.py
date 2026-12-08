"""
task_progress_detail 字段独立 CRUD 路由
"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ...core.database import get_biz_db
from ...services.auth_service import get_current_user
from ...schemas.sc.sc_wifi import TaskProgressSetRequest, TaskProgressReplaceRequest
from ...services.sc.sc_wifi.sc_wifi_service import (
    get_task_progress_detail,
    set_task_progress_detail,
    replace_task_progress_detail,
    clear_task_progress_detail,
)

router = APIRouter(
    prefix="/task_progress_detail",
    tags=["任务进度详情"],
)


@router.get("/{task_id}", dependencies=[Depends(get_current_user)])
def get_progress(
    task_id: int,
    include_time: bool = Query(
        False, description="true 时每次触客返回 {visit_status, visit_time}，默认 false 保持状态字符串格式"
    ),
    db: Session = Depends(get_biz_db),
):
    """获取任务进度详情（Read）"""
    progress_detail, err = get_task_progress_detail(db, task_id, include_time=include_time)
    if err:
        return {"code": 400, "msg": err, "data": None}
    return {
        "code": 200,
        "msg": "success",
        "data": progress_detail,
    }


@router.post("/{task_id}", dependencies=[Depends(get_current_user)])
def set_progress(
    task_id: int,
    request: TaskProgressSetRequest,
    db: Session = Depends(get_biz_db),
):
    """设置任务进度详情 - 追加单条触客记录（Create）"""
    success, err = set_task_progress_detail(
        db=db,
        task_id=task_id,
        point_id=request.point_id,
        visit_count=request.visit_count,
        visit_status=request.visit_status,
    )
    if not success:
        return {"code": 400, "msg": err, "data": None}
    return {
        "code": 200,
        "msg": f"触客记录设置成功：点位{request.point_id} - {request.visit_count} - {request.visit_status}",
    }


@router.put("/{task_id}", dependencies=[Depends(get_current_user)])
def replace_progress(
    task_id: int,
    request: TaskProgressReplaceRequest,
    db: Session = Depends(get_biz_db),
):
    """整体替换任务进度详情（Update）"""
    success, err = replace_task_progress_detail(
        db=db,
        task_id=task_id,
        progress_detail=request.task_progress_detail,
    )
    if not success:
        return {"code": 400, "msg": err, "data": None}
    return {
        "code": 200,
        "msg": "任务进度详情替换成功",
    }


@router.delete("/{task_id}", dependencies=[Depends(get_current_user)])
def clear_progress(
    task_id: int,
    db: Session = Depends(get_biz_db),
):
    """清空任务进度详情（Delete）"""
    success, err = clear_task_progress_detail(db=db, task_id=task_id)
    if not success:
        return {"code": 400, "msg": err, "data": None}
    return {
        "code": 200,
        "msg": "任务进度详情已清空",
    }
