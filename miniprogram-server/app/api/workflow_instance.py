from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List, Optional
from pydantic import BaseModel, Field
from datetime import datetime
import logging

from ..core.database import get_workflow_db, get_biz_db
from ..core.user_roles import is_admin_user
from ..services.auth_service import get_current_user
from ..models.user import User
from ..models.jk.jk_workflow import JkWorkflow
from ..models.jk.jk_sjxs import JkSjxs
from ..models.workflow_binding import WfBizBinding, WfInstance, WfInstanceRecord
from ..models.workflow import WfFlowDefinition, WfFlowNode, WfFlowNodeApprover

router = APIRouter(prefix="/workflow", tags=["工作流审核"])


# ==================== Pydantic 模型 ====================

class StartInstanceRequest(BaseModel):
    """发起审核请求"""
    biz_type: str = Field(..., description="业务类型标识（如: jk_sjxs）")
    biz_id: int = Field(..., description="业务记录ID")
    title: Optional[str] = Field(None, description="流程标题（如：工单号）")
    submitter_info: Optional[str] = Field(None, description="提交人信息")
    reviewers: Optional[List[dict]] = Field(None, description="审核人列表，格式: [{\"reviewer\": \"张三\", \"level\": 1}]")


class ApproveRequest(BaseModel):
    """审批请求"""
    instance_id: int = Field(..., description="流程实例ID")
    action: str = Field(..., description="审批动作: approve=通过, reject=驳回")
    comment: Optional[str] = Field(None, description="审批意见")


class InstanceResponse(BaseModel):
    """流程实例响应"""
    id: int
    flow_definition_id: int
    biz_type: str
    biz_id: int
    title: Optional[str]
    submitter_id: int
    current_node_id: Optional[int]
    status: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class RecordResponse(BaseModel):
    """审核记录响应"""
    id: int
    instance_id: int
    node_id: int
    approver_id: int
    action: str
    comment: Optional[str]
    created_at: datetime

    class Config:
        from_attributes = True


class InstanceDetailResponse(InstanceResponse):
    """流程实例详情响应"""
    records: List[RecordResponse] = []


# ==================== API 接口 ====================

@router.post("/start", response_model=InstanceResponse, summary="发起审核流程")
async def start_instance(
    req: StartInstanceRequest,
    db: Session = Depends(get_workflow_db),
    biz_db: Session = Depends(get_biz_db),
    current_user: User = Depends(get_current_user),
):
    """
    发起审核流程
    1. 根据 biz_type 查找绑定的流程定义
    2. 创建流程实例
    3. 将当前节点设置为第一个审批节点
    4. 同步到 jk_workflow 表
    """
    # 查找绑定的流程定义
    binding = (
        db.query(WfBizBinding)
        .filter(
            WfBizBinding.biz_type == req.biz_type,
            WfBizBinding.is_active == True,
        )
        .first()
    )
    if not binding:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"业务类型 '{req.biz_type}' 未绑定审核流程",
        )

    # 获取流程定义
    flow_def = db.query(WfFlowDefinition).filter(WfFlowDefinition.id == binding.flow_definition_id).first()
    if not flow_def:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="流程定义不存在",
        )

    # 获取所有审批节点（按 sort_order 排序）
    approve_nodes = (
        db.query(WfFlowNode)
        .filter(
            WfFlowNode.flow_definition_id == flow_def.id,
            WfFlowNode.node_type == "approve",
        )
        .order_by(WfFlowNode.sort_order)
        .all()
    )
    if not approve_nodes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="流程定义中没有审批节点",
        )

    first_approve_node = approve_nodes[0]

    # 检查是否已存在进行中的实例
    existing = (
        db.query(WfInstance)
        .filter(
            WfInstance.biz_type == req.biz_type,
            WfInstance.biz_id == req.biz_id,
            WfInstance.status == "pending",
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="该业务记录已存在进行中的审核流程",
        )

    # 创建流程实例
    instance = WfInstance(
        flow_definition_id=flow_def.id,
        biz_type=req.biz_type,
        biz_id=req.biz_id,
        title=req.title,
        submitter_id=current_user.id,
        current_node_id=first_approve_node.id,
        status="pending",
    )
    db.add(instance)
    db.flush()

    # 同步到 jk_workflow 表
    try:
        # 生成工单号
        work_order_no = f"WO-{req.biz_type}-{datetime.now().strftime('%Y%m%d%H%M%S')}-{req.biz_id}"

        # 构建审核人信息
        reviewer_map = {}
        if req.reviewers:
            for r in req.reviewers:
                level = r.get("level", 1)
                reviewer_map[level] = r.get("reviewer", "")

        # 获取每个节点的第一个审批人
        for i, node in enumerate(approve_nodes[:10], 1):
            if i not in reviewer_map:
                approver = (
                    db.query(WfFlowNodeApprover)
                    .filter(WfFlowNodeApprover.flow_node_id == node.id)
                    .first()
                )
                if approver:
                    reviewer_map[i] = approver.ref_name if hasattr(approver, 'ref_name') else str(approver.ref_id)

        # 构建 jk_workflow 数据
        jk_workflow_data = {
            "work_order_no": work_order_no,
            "business_type": req.biz_type,
            "submitter_info": req.submitter_info or f"用户ID:{current_user.id}",
            "remark": f"流程实例ID:{instance.id}",
        }

        # 设置审核人和初始状态
        for i in range(1, 11):
            jk_workflow_data[f"reviewer_{i}"] = reviewer_map.get(i)
            jk_workflow_data[f"review_status_{i}"] = "pending" if i == 1 else None

        # 创建 jk_workflow 记录
        jk_workflow = JkWorkflow(**jk_workflow_data)
        biz_db.add(jk_workflow)
        biz_db.commit()

    except Exception as e:
        # 同步失败不影响主流程
        logging.getLogger(__name__).warning("同步 jk_workflow 失败: %s", e)
        biz_db.rollback()

    # 同步更新 jk_sjxs 表 - 设置流程状态为待审核，但不闭环
    if req.biz_type == "jk_sjxs":
        try:
            sjxs = biz_db.query(JkSjxs).filter(JkSjxs.id == req.biz_id).first()
            if sjxs:
                sjxs.flow_instance_id = instance.id
                sjxs.flow_status = "pending"
                sjxs.is_closed_loop = False
                biz_db.commit()
        except Exception as e:
            logging.getLogger(__name__).warning("同步 jk_sjxs 失败: %s", e)
            biz_db.rollback()

    db.commit()
    db.refresh(instance)

    return instance


@router.get("/instance/{instance_id}", response_model=InstanceDetailResponse, summary="获取流程实例详情")
async def get_instance_detail(
    instance_id: int,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    """获取流程实例详情，包括所有审核记录

    安全：仅允许提交人本人或管理员查看
    """
    instance = db.query(WfInstance).filter(WfInstance.id == instance_id).first()
    if not instance:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="流程实例不存在",
        )

    # 服务端鉴权（2026-12-05 H1）：仅提交人本人或管理员可查看。
    # WHY 不用 user_type：Dash 默认值是 '0'（含义「系统用户」），
    # 旧判定 ``user_type != '00'`` 对所有人都成立，等于没有校验。
    if instance.submitter_id != current_user.id and not is_admin_user(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="无权查看他人流程实例",
        )

    # 查询审核记录
    records = (
        db.query(WfInstanceRecord)
        .filter(WfInstanceRecord.instance_id == instance_id)
        .order_by(WfInstanceRecord.created_at)
        .all()
    )

    result = InstanceDetailResponse(
        id=instance.id,
        flow_definition_id=instance.flow_definition_id,
        biz_type=instance.biz_type,
        biz_id=instance.biz_id,
        title=instance.title,
        submitter_id=instance.submitter_id,
        current_node_id=instance.current_node_id,
        status=instance.status,
        created_at=instance.created_at,
        updated_at=instance.updated_at,
        records=[RecordResponse.from_orm(r) for r in records],
    )

    return result


@router.get("/instances", response_model=List[InstanceResponse], summary="获取流程实例列表")
async def list_instances(
    biz_type: Optional[str] = None,
    biz_id: Optional[int] = None,
    flow_status: Optional[str] = None,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    """获取流程实例列表，支持按业务类型、业务ID、状态筛选"""
    query = db.query(WfInstance)

    if biz_type:
        query = query.filter(WfInstance.biz_type == biz_type)
    if biz_id:
        query = query.filter(WfInstance.biz_id == biz_id)
    if flow_status:
        query = query.filter(WfInstance.status == flow_status)

    instances = query.order_by(WfInstance.created_at.desc()).all()
    return instances


@router.post("/approve", response_model=RecordResponse, summary="执行审批操作")
async def approve_instance(
    req: ApproveRequest,
    db: Session = Depends(get_workflow_db),
    biz_db: Session = Depends(get_biz_db),
    current_user: User = Depends(get_current_user),
):
    """
    执行审批操作
    1. 验证当前用户是否是当前节点的审批人
    2. 记录审批操作
    3. 根据审批结果更新实例状态或流转到下一节点
    4. 同步更新 jk_workflow 表中对应审核人的 review_status
    5. 全部通过后更新 jk_sjxs.is_closed_loop = True (已闭环)
    6. 驳回时更新 jk_sjxs.is_closed_loop = False (待审核)
    """
    instance = db.query(WfInstance).filter(WfInstance.id == req.instance_id).first()
    if not instance:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="流程实例不存在")
    if instance.status != "pending":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="该流程实例已结束")

    current_node = db.query(WfFlowNode).filter(WfFlowNode.id == instance.current_node_id).first()
    if not current_node:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="当前节点不存在")

    is_approver = (
        db.query(WfFlowNodeApprover)
        .filter(
            WfFlowNodeApprover.flow_node_id == current_node.id,
            WfFlowNodeApprover.ref_id == current_user.id,
        )
        .first()
    )
    if not is_approver:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="您不是当前节点的审批人")

    record = WfInstanceRecord(
        instance_id=instance.id,
        node_id=current_node.id,
        approver_id=current_user.id,
        action=req.action,
        comment=req.comment,
    )
    db.add(record)

    approve_nodes = (
        db.query(WfFlowNode)
        .filter(
            WfFlowNode.flow_definition_id == instance.flow_definition_id,
            WfFlowNode.node_type == "approve",
        )
        .order_by(WfFlowNode.sort_order)
        .all()
    )
    current_node_index = None
    for i, node in enumerate(approve_nodes, 1):
        if node.id == current_node.id:
            current_node_index = i
            break

    jk_workflow = biz_db.query(JkWorkflow).filter(JkWorkflow.flow_instance_id == instance.id).first()
    if not jk_workflow:
        jk_workflow = biz_db.query(JkWorkflow).filter(
            JkWorkflow.remark.contains(f"流程实例ID:{instance.id}")
        ).first()

    if req.action == "reject":
        instance.status = "rejected"
        if jk_workflow and current_node_index:
            try:
                setattr(jk_workflow, f"review_status_{current_node_index}", "rejected")
                biz_db.commit()
                logger.info(f"[workflow] 工单 {jk_workflow.work_order_no} 第{current_node_index}级审核已驳回")
            except Exception as e:
                logger.error(f"[workflow] 同步 jk_workflow 驳回状态失败: {e}")
                biz_db.rollback()

        if instance.biz_type == "jk_sjxs":
            try:
                sjxs = biz_db.query(JkSjxs).filter(JkSjxs.id == instance.biz_id).first()
                if sjxs:
                    sjxs.flow_status = "rejected"
                    sjxs.is_closed_loop = False
                    biz_db.commit()
                    logger.info(f"[workflow] jk_sjxs#{sjxs.id} 驳回, is_closed_loop=False (待审核)")
            except Exception as e:
                logger.error(f"[workflow] 同步 jk_sjxs 驳回状态失败: {e}")
                biz_db.rollback()
    else:
        next_node = (
            db.query(WfFlowNode)
            .filter(
                WfFlowNode.flow_definition_id == instance.flow_definition_id,
                WfFlowNode.node_type == "approve",
                WfFlowNode.sort_order > current_node.sort_order,
            )
            .order_by(WfFlowNode.sort_order)
            .first()
        )

        if jk_workflow and current_node_index:
            try:
                setattr(jk_workflow, f"review_status_{current_node_index}", "approved")
                if next_node:
                    next_node_index = current_node_index + 1
                    if next_node_index <= 10:
                        setattr(jk_workflow, f"review_status_{next_node_index}", "pending")
                biz_db.commit()
                logger.info(f"[workflow] 工单 {jk_workflow.work_order_no} 第{current_node_index}级审核已通过")
            except Exception as e:
                logger.error(f"[workflow] 同步 jk_workflow 通过状态失败: {e}")
                biz_db.rollback()

        if next_node:
            instance.current_node_id = next_node.id
            logger.info(f"[workflow] 流转到下一审批节点: {next_node.name} (id={next_node.id})")
        else:
            instance.status = "approved"
            instance.current_node_id = None
            logger.info(f"[workflow] 所有审批节点已通过，流程实例 {instance.id} 完成")
            if instance.biz_type == "jk_sjxs":
                try:
                    sjxs = biz_db.query(JkSjxs).filter(JkSjxs.id == instance.biz_id).first()
                    if sjxs:
                        sjxs.flow_status = "approved"
                        sjxs.is_closed_loop = True
                        biz_db.commit()
                        logger.info(f"[workflow] jk_sjxs#{sjxs.id} 全部通过, is_closed_loop=True (已闭环)")
                except Exception as e:
                    logger.error(f"[workflow] 同步 jk_sjxs 闭环状态失败: {e}")
                    biz_db.rollback()

    db.commit()
    db.refresh(record)

    return record


@router.get("/pending", response_model=List[InstanceResponse], summary="获取待审批列表")
async def get_pending_instances(
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    """获取当前用户需要审批的流程实例列表"""
    # 查找当前用户作为审批人的节点
    approver_nodes = (
        db.query(WfFlowNodeApprover.flow_node_id)
        .filter(WfFlowNodeApprover.ref_id == current_user.id)
        .subquery()
    )

    # 查找这些节点对应的进行中的实例
    instances = (
        db.query(WfInstance)
        .filter(
            WfInstance.current_node_id.in_(approver_nodes),
            WfInstance.status == "pending",
        )
        .order_by(WfInstance.created_at.desc())
        .all()
    )

    return instances


@router.get("/binding/{biz_type}", summary="获取业务绑定的流程定义")
async def get_biz_binding(
    biz_type: str,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    """获取指定业务类型绑定的流程定义"""
    binding = (
        db.query(WfBizBinding)
        .filter(
            WfBizBinding.biz_type == biz_type,
            WfBizBinding.is_active == True,
        )
        .first()
    )
    if not binding:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"业务类型 '{biz_type}' 未绑定审核流程",
        )

    flow_def = db.query(WfFlowDefinition).filter(WfFlowDefinition.id == binding.flow_definition_id).first()

    # 获取流程节点
    nodes = (
        db.query(WfFlowNode)
        .filter(WfFlowNode.flow_definition_id == flow_def.id)
        .order_by(WfFlowNode.sort_order)
        .all()
    )

    return {
        "binding": binding,
        "flow_definition": flow_def,
        "nodes": nodes,
    }
