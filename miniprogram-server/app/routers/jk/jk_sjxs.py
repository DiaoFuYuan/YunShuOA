import logging
import traceback
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from datetime import datetime

from ...core.database import get_biz_db as get_db
from ...core.database import get_shared_db, get_workflow_db
from ...core.database import WorkflowSessionLocal, BizSessionLocal, SharedSessionLocal
from ...models.user import User
from ...schemas.jk.jk_sjxs import JkSjxs as JkSjxsSchema
from ...schemas.jk.jk_sjxs import JkSjxsCreate, JkSjxsUpdate, UserInfo
from ...services.auth_service import get_current_user
from ...services.jk.jk_sjxs.jk_sjxs_service import (
    create_jk_sjxs as create_jk_sjxs_item,
    delete_jk_sjxs as delete_jk_sjxs_item,
    get_jk_sjxs as get_jk_sjxs_item,
    list_jk_sjxs as list_jk_sjxs_items,
    update_jk_sjxs as update_jk_sjxs_item,
)
from ...models.workflow_binding import WfBizBinding, WfInstance
from ...models.workflow import WfFlowDefinition, WfFlowNode, WfFlowNodeApprover
from ...models.jk.jk_workflow import JkWorkflow
from sqlalchemy import text

logger = logging.getLogger(__name__)


def _build_user_info_map(shared_db: Session, user_ids: list[int]) -> dict:
    if not user_ids:
        return {}
    users = shared_db.query(User).filter(User.id.in_(user_ids)).all()
    dept_ids = list({u.dept_id for u in users if u.dept_id})
    dept_map = {}
    if dept_ids:
        rows = shared_db.execute(
            text("SELECT dept_id, dept_name, dept_full_name FROM sys_dept WHERE dept_id IN :ids"),
            {"ids": tuple(dept_ids)},
        ).fetchall()
        dept_map = {r[0]: (r[1], r[2]) for r in rows}

    result = {}
    for u in users:
        dept_info = dept_map.get(u.dept_id, (None, None))
        result[u.id] = UserInfo(
            user_id=u.id,
            user_name=u.phone,
            nick_name=u.nickname,
            real_name=u.real_name,
            phonenumber=u.phone,
            avatar=u.avatar_url,
            sex=u.sex,
            email=u.email,
            department=u.department,
            dept_id=u.dept_id,
            dept_name=dept_info[0],
            dept_full_name=dept_info[1],
        )
    return result


def _attach_user_info(rows: list, shared_db: Session) -> list:
    if not rows:
        return rows
    user_ids = list({r.user_id for r in rows})
    info_map = _build_user_info_map(shared_db, user_ids)
    for r in rows:
        r.user_info = info_map.get(r.user_id)
    return rows


def _resolve_reviewer_names(shared_db: Session, reviewer_ids: list[int]) -> dict:
    """根据用户ID列表从 shared_db 查询用户姓名"""
    if not reviewer_ids:
        return {}
    users = shared_db.query(User).filter(User.id.in_(reviewer_ids)).all()
    result = {}
    for u in users:
        display_name = u.real_name or u.nickname or u.phone or str(u.id)
        result[u.id] = display_name
    return result


def _auto_start_workflow(biz_type: str, biz_id: int, user_id: int, title: str = None, submitter_info: str = None):
    """自动发起审核流程
    1. 查询 wf_biz_binding 找到绑定的流程定义
    2. 查询 wf_flow_node 找到审批节点
    3. 查询 wf_flow_node_approver 找到审核人
    4. 从 shared_db 解析审核人姓名
    5. 创建 wf_instance 流程实例
    6. 创建 jk_workflow 工单记录 (含 biz_id / flow_instance_id 精确关联)
    """
    wf_db = WorkflowSessionLocal()
    biz_db = BizSessionLocal()
    shared_db = SharedSessionLocal()
    try:
        binding = wf_db.query(WfBizBinding).filter(
            WfBizBinding.biz_type == biz_type,
            WfBizBinding.is_active == True,
        ).first()
        if not binding:
            logger.warning(f"[workflow] biz_type={biz_type} 未绑定审核流程，跳过")
            return None

        flow_def = wf_db.query(WfFlowDefinition).filter(WfFlowDefinition.id == binding.flow_definition_id).first()
        if not flow_def:
            logger.warning(f"[workflow] 流程定义 id={binding.flow_definition_id} 不存在")
            return None

        approve_nodes = (
            wf_db.query(WfFlowNode)
            .filter(WfFlowNode.flow_definition_id == flow_def.id, WfFlowNode.node_type == "approve")
            .order_by(WfFlowNode.sort_order)
            .all()
        )
        if not approve_nodes:
            logger.warning(f"[workflow] 流程定义 {flow_def.name} 没有审批节点")
            return None

        existing = wf_db.query(WfInstance).filter(
            WfInstance.biz_type == biz_type,
            WfInstance.biz_id == biz_id,
            WfInstance.status == "pending",
        ).first()
        if existing:
            logger.info(f"[workflow] biz_type={biz_type} biz_id={biz_id} 已存在进行中的审核实例 {existing.id}")
            return None

        instance = WfInstance(
            flow_definition_id=flow_def.id,
            biz_type=biz_type,
            biz_id=biz_id,
            title=title or f"{biz_type}#{biz_id}",
            submitter_id=user_id,
            current_node_id=approve_nodes[0].id,
            status="pending",
        )
        wf_db.add(instance)
        wf_db.flush()
        logger.info(f"[workflow] 创建流程实例 id={instance.id}, 流程={flow_def.name}, 审批节点数={len(approve_nodes)}")

        try:
            work_order_no = f"WO-{biz_type}-{datetime.now().strftime('%Y%m%d%H%M%S')}-{biz_id}"

            all_approver_ids = []
            node_approver_map = {}
            for i, node in enumerate(approve_nodes[:10], 1):
                approver = wf_db.query(WfFlowNodeApprover).filter(WfFlowNodeApprover.flow_node_id == node.id).first()
                if approver and approver.ref_id:
                    node_approver_map[i] = approver.ref_id
                    all_approver_ids.append(approver.ref_id)

            name_map = _resolve_reviewer_names(shared_db, all_approver_ids)

            reviewer_map = {}
            for level, ref_id in node_approver_map.items():
                reviewer_map[level] = name_map.get(ref_id, str(ref_id))

            jk_workflow_data = {
                "work_order_no": work_order_no,
                "business_type": biz_type,
                "biz_id": biz_id,
                "flow_instance_id": instance.id,
                "submitter_info": submitter_info or f"用户ID:{user_id}",
                "remark": f"流程实例ID:{instance.id}",
            }
            for i in range(1, 11):
                jk_workflow_data[f"reviewer_{i}"] = reviewer_map.get(i)
                jk_workflow_data[f"review_status_{i}"] = "pending" if i == 1 else None

            jk_workflow = JkWorkflow(**jk_workflow_data)
            biz_db.add(jk_workflow)
            biz_db.commit()
            logger.info(f"[workflow] 创建 jk_workflow 工单 {work_order_no}, 审核人: {reviewer_map}")
        except Exception as e:
            logger.error(f"[workflow] 同步 jk_workflow 失败: {e}\n{traceback.format_exc()}")
            biz_db.rollback()

        wf_db.commit()
        return instance.id
    except Exception as e:
        logger.error(f"[workflow] 自动发起审核失败: {e}\n{traceback.format_exc()}")
        wf_db.rollback()
        return None
    finally:
        wf_db.close()
        biz_db.close()
        shared_db.close()


router = APIRouter(
    prefix="/jk_sjxs",
    tags=["jk_sjxs"],
    responses={404: {"description": "Not found"}},
)


@router.get("/", response_model=List[JkSjxsSchema], response_model_by_alias=False)
def read_jk_sjxs(
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_db),
    shared_db: Session = Depends(get_shared_db),
    current_user: User = Depends(get_current_user),
):
    rows = list_jk_sjxs_items(db, user_id=int(current_user.id), skip=skip, limit=limit)
    _attach_user_info(rows, shared_db)
    return rows


@router.get("/{row_id}", response_model=JkSjxsSchema, response_model_by_alias=False)
def read_jk_sjxs_item(
    row_id: int,
    db: Session = Depends(get_db),
    shared_db: Session = Depends(get_shared_db),
    current_user: User = Depends(get_current_user),
):
    row = get_jk_sjxs_item(db, user_id=int(current_user.id), row_id=row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="jk_sjxs not found")
    _attach_user_info([row], shared_db)
    return row


@router.post("/", response_model=JkSjxsSchema, response_model_by_alias=False)
def create_jk_sjxs(
    payload: JkSjxsCreate,
    db: Session = Depends(get_db),
    shared_db: Session = Depends(get_shared_db),
    current_user: User = Depends(get_current_user),
):
    direct_close = payload.is_closed_loop is True
    try:
        row = create_jk_sjxs_item(
            db, user_id=int(current_user.id), payload=payload.model_dump(exclude_unset=True)
        )
    except Exception as e:
        logger.error(f"create_jk_sjxs_item failed: {e}\n{traceback.format_exc()}")
        db.rollback()
        raise HTTPException(status_code=400, detail=f"商机创建失败: {e}")

    try:
        if direct_close:
            row.flow_instance_id = None
            row.flow_status = "approved"
            db.commit()
            db.refresh(row)
        else:
            flow_instance_id = _auto_start_workflow(
                biz_type="jk_sjxs",
                biz_id=row.id,
                user_id=int(current_user.id),
                title=f"商机#{row.id}",
                submitter_info=f"用户ID:{current_user.id}",
            )
            if flow_instance_id:
                row.flow_instance_id = flow_instance_id
                row.flow_status = "pending"
                row.is_closed_loop = False
                db.commit()
                db.refresh(row)
    except Exception as e:
        logger.error(f"_auto_start_workflow post-processing failed: {e}\n{traceback.format_exc()}")
        db.rollback()

    try:
        _attach_user_info([row], shared_db)
    except Exception as e:
        logger.warning(f"_attach_user_info failed: {e}")

    return row


@router.put("/{row_id}", response_model=JkSjxsSchema, response_model_by_alias=False)
def update_jk_sjxs(
    row_id: int,
    payload: JkSjxsUpdate,
    db: Session = Depends(get_db),
    shared_db: Session = Depends(get_shared_db),
    current_user: User = Depends(get_current_user),
):
    try:
        row = update_jk_sjxs_item(
            db,
            user_id=int(current_user.id),
            row_id=row_id,
            payload=payload.model_dump(exclude_unset=True),
        )
    except Exception as e:
        logger.error(f"update_jk_sjxs failed: {e}\n{traceback.format_exc()}")
        db.rollback()
        raise HTTPException(status_code=400, detail=f"商机更新失败: {e}")
    if row is None:
        raise HTTPException(status_code=404, detail="jk_sjxs not found")
    _attach_user_info([row], shared_db)
    return row


@router.delete("/{row_id}", response_model_by_alias=False)
def delete_jk_sjxs(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ok = delete_jk_sjxs_item(db, user_id=int(current_user.id), row_id=row_id)
    if not ok:
        raise HTTPException(status_code=404, detail="jk_sjxs not found")
    return {"deleted": True, "id": row_id}
