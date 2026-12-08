from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from config.enums import BusinessType
from config.get_db import get_workflow_db, get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.do.sys_do.workflow_do import (
    WfFlowDefinition,
    WfFlowNode,
    WfFlowNodeApprover,
    WfFlowTransition,
    WfInstance,
    WfInstanceNode,
    WfInstanceLog,
    WfTodo,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from utils.log_util import logger
from utils.response_util import ResponseUtil


workflowController = APIRouter(prefix='/workflow', dependencies=[Depends(LoginService.get_current_user)])


class ApproverConfig(BaseModel):
    approver_type: str
    ref_id: Optional[int] = None


class FlowNodeCreate(BaseModel):
    name: str
    node_type: str
    sort_order: int = 0
    approval_mode: Optional[str] = 'OR'
    timeout_hours: Optional[int] = None
    reject_to_node_id: Optional[int] = None
    condition_expr: Optional[dict] = None
    approvers: Optional[list[ApproverConfig]] = None
    position: Optional[dict] = None


class FlowEdgeCreate(BaseModel):
    id: str
    source: str
    target: str
    label: Optional[str] = None


class FlowDefinitionCreate(BaseModel):
    name: str
    biz_type: str
    biz_module: str
    description: Optional[str] = None
    nodes: list[FlowNodeCreate]
    edges: Optional[list[FlowEdgeCreate]] = None


class FlowDefinitionUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    is_active: Optional[bool] = None
    nodes: Optional[list[FlowNodeCreate]] = None
    edges: Optional[list[FlowEdgeCreate]] = None


class StartFlowRequest(BaseModel):
    biz_type: str
    biz_id: str
    biz_data: Optional[dict] = None
    title: Optional[str] = None
    submitter_id: Optional[int] = None


class ApproveRequest(BaseModel):
    user_id: Optional[int] = None
    comment: Optional[str] = None
    attachments: Optional[dict] = None


class RejectRequest(BaseModel):
    user_id: Optional[int] = None
    comment: Optional[str] = None
    return_to_node_id: Optional[int] = None


@workflowController.get(
    '/definitions',
    dependencies=[Depends(CheckUserInterfaceAuth('workflow:definition:list'))],
)
async def list_definitions(
    request: Request,
    biz_type: Optional[str] = Query(None),
    is_active: Optional[bool] = Query(None),
    query_db: AsyncSession = Depends(get_workflow_db),
):
    stmt = select(WfFlowDefinition).options(
        selectinload(WfFlowDefinition.nodes).selectinload(WfFlowNode.approvers)
    )
    if biz_type:
        stmt = stmt.where(WfFlowDefinition.biz_type == biz_type)
    if is_active is not None:
        stmt = stmt.where(WfFlowDefinition.is_active == is_active)
    stmt = stmt.order_by(WfFlowDefinition.created_at.desc())
    result = await query_db.execute(stmt)
    definitions = result.scalars().all()

    data = []
    for d in definitions:
        nodes = []
        for n in d.nodes:
            approvers = [{'approver_type': a.approver_type, 'ref_id': a.ref_id} for a in n.approvers]
            nodes.append({
                'id': str(n.id),
                'name': n.name,
                'node_type': n.node_type,
                'sort_order': n.sort_order,
                'approval_mode': n.approval_mode,
                'timeout_hours': n.timeout_hours,
                'reject_to_node_id': n.reject_to_node_id,
                'condition_expr': n.condition_expr,
                'pos_x': n.pos_x,
                'pos_y': n.pos_y,
                'approvers': approvers,
            })

        transitions = []
        t_result = await query_db.execute(
            select(WfFlowTransition).where(
                WfFlowTransition.from_node_id.in_([n.id for n in d.nodes])
            )
        )
        for t in t_result.scalars().all():
            transitions.append({
                'id': str(t.id),
                'from_node_id': t.from_node_id,
                'to_node_id': t.to_node_id,
                'condition_expr': t.condition_expr,
                'sort_order': t.sort_order,
            })

        data.append({
            'id': d.id,
            'name': d.name,
            'biz_type': d.biz_type,
            'biz_module': d.biz_module,
            'version': d.version,
            'is_active': d.is_active,
            'description': d.description,
            'created_by': d.created_by,
            'created_at': d.created_at.isoformat() if d.created_at else None,
            'updated_at': d.updated_at.isoformat() if d.updated_at else None,
            'nodes': nodes,
            'transitions': transitions,
        })

    return ResponseUtil.success(data=data)


@workflowController.get(
    '/definitions/{def_id}',
    dependencies=[Depends(CheckUserInterfaceAuth('workflow:definition:query'))],
)
async def get_definition(
    request: Request,
    def_id: int,
    query_db: AsyncSession = Depends(get_workflow_db),
):
    result = await query_db.execute(
        select(WfFlowDefinition)
        .where(WfFlowDefinition.id == def_id)
        .options(selectinload(WfFlowDefinition.nodes).selectinload(WfFlowNode.approvers))
    )
    d = result.scalars().first()
    if not d:
        return ResponseUtil.failure(msg='流程定义不存在')

    nodes = []
    for n in d.nodes:
        approvers = [{'approver_type': a.approver_type, 'ref_id': a.ref_id} for a in n.approvers]
        nodes.append({
            'id': str(n.id),
            'name': n.name,
            'node_type': n.node_type,
            'sort_order': n.sort_order,
            'approval_mode': n.approval_mode,
            'timeout_hours': n.timeout_hours,
            'reject_to_node_id': n.reject_to_node_id,
            'condition_expr': n.condition_expr,
            'pos_x': n.pos_x,
            'pos_y': n.pos_y,
            'approvers': approvers,
        })

    transitions = []
    t_result = await query_db.execute(
        select(WfFlowTransition).where(
            WfFlowTransition.from_node_id.in_([n.id for n in d.nodes])
        )
    )
    for t in t_result.scalars().all():
        transitions.append({
            'id': str(t.id),
            'from_node_id': t.from_node_id,
            'to_node_id': t.to_node_id,
            'condition_expr': t.condition_expr,
            'sort_order': t.sort_order,
        })

    data = {
        'id': d.id,
        'name': d.name,
        'biz_type': d.biz_type,
        'biz_module': d.biz_module,
        'version': d.version,
        'is_active': d.is_active,
        'description': d.description,
        'created_by': d.created_by,
        'created_at': d.created_at.isoformat() if d.created_at else None,
        'updated_at': d.updated_at.isoformat() if d.updated_at else None,
        'nodes': nodes,
        'transitions': transitions,
    }
    return ResponseUtil.success(data=data)


@workflowController.post(
    '/definitions',
    dependencies=[Depends(CheckUserInterfaceAuth('workflow:definition:add'))],
)
@Log(title='流程管理', business_type=BusinessType.INSERT)
async def create_definition(
    request: Request,
    body: FlowDefinitionCreate,
    query_db: AsyncSession = Depends(get_workflow_db),
    log_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    flow_def = WfFlowDefinition(
        name=body.name,
        biz_type=body.biz_type,
        biz_module=body.biz_module,
        description=body.description,
        created_by=current_user.user.user_id,
    )
    query_db.add(flow_def)
    await query_db.flush()

    for node_data in body.nodes:
        node = WfFlowNode(
            flow_definition_id=flow_def.id,
            name=node_data.name,
            node_type=node_data.node_type,
            sort_order=node_data.sort_order,
            approval_mode=node_data.approval_mode or 'OR',
            timeout_hours=node_data.timeout_hours,
            reject_to_node_id=node_data.reject_to_node_id,
            condition_expr=node_data.condition_expr,
            pos_x=node_data.position.get('x', 0) if node_data.position else 0,
            pos_y=node_data.position.get('y', 0) if node_data.position else 0,
        )
        query_db.add(node)
        await query_db.flush()

        if node_data.approvers:
            for approver_data in node_data.approvers:
                approver = WfFlowNodeApprover(
                    flow_node_id=node.id,
                    approver_type=approver_data.approver_type,
                    ref_id=approver_data.ref_id,
                )
                query_db.add(approver)

    new_id = flow_def.id
    await query_db.commit()
    logger.info('流程定义创建成功')
    return ResponseUtil.success(msg='创建成功', data={'id': new_id})


@workflowController.put(
    '/definitions/{def_id}',
    dependencies=[Depends(CheckUserInterfaceAuth('workflow:definition:edit'))],
)
@Log(title='流程管理', business_type=BusinessType.UPDATE)
async def update_definition(
    request: Request,
    def_id: int,
    body: FlowDefinitionUpdate,
    query_db: AsyncSession = Depends(get_workflow_db),
    log_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await query_db.execute(select(WfFlowDefinition).where(WfFlowDefinition.id == def_id))
    flow_def = result.scalars().first()
    if not flow_def:
        return ResponseUtil.failure(msg='流程定义不存在')

    if body.name is not None:
        flow_def.name = body.name
    if body.description is not None:
        flow_def.description = body.description
    if body.is_active is not None:
        flow_def.is_active = body.is_active

    if body.nodes is not None:
        await query_db.execute(
            WfFlowNodeApprover.__table__.delete().where(
                WfFlowNodeApprover.flow_node_id.in_(
                    select(WfFlowNode.id).where(WfFlowNode.flow_definition_id == def_id)
                )
            )
        )
        await query_db.execute(
            WfFlowTransition.__table__.delete().where(
                WfFlowTransition.from_node_id.in_(
                    select(WfFlowNode.id).where(WfFlowNode.flow_definition_id == def_id)
                )
            )
        )
        await query_db.execute(
            WfFlowNode.__table__.delete().where(WfFlowNode.flow_definition_id == def_id)
        )

        for node_data in body.nodes:
            node = WfFlowNode(
                flow_definition_id=def_id,
                name=node_data.name,
                node_type=node_data.node_type,
                sort_order=node_data.sort_order,
                approval_mode=node_data.approval_mode or 'OR',
                timeout_hours=node_data.timeout_hours,
                reject_to_node_id=node_data.reject_to_node_id,
                condition_expr=node_data.condition_expr,
                pos_x=node_data.position.get('x', 0) if node_data.position else 0,
                pos_y=node_data.position.get('y', 0) if node_data.position else 0,
            )
            query_db.add(node)
            await query_db.flush()

            if node_data.approvers:
                for approver_data in node_data.approvers:
                    approver = WfFlowNodeApprover(
                        flow_node_id=node.id,
                        approver_type=approver_data.approver_type,
                        ref_id=approver_data.ref_id,
                    )
                    query_db.add(approver)

        flow_def.version = (flow_def.version or 1) + 1

    await query_db.commit()
    logger.info('流程定义更新成功')
    return ResponseUtil.success(msg='更新成功')


@workflowController.delete(
    '/definitions/{def_id}',
    dependencies=[Depends(CheckUserInterfaceAuth('workflow:definition:remove'))],
)
@Log(title='流程管理', business_type=BusinessType.DELETE)
async def delete_definition(
    request: Request,
    def_id: int,
    query_db: AsyncSession = Depends(get_workflow_db),
    log_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await query_db.execute(select(WfFlowDefinition).where(WfFlowDefinition.id == def_id))
    flow_def = result.scalars().first()
    if not flow_def:
        return ResponseUtil.failure(msg='流程定义不存在')

    node_ids_subq = select(WfFlowNode.id).where(WfFlowNode.flow_definition_id == def_id)
    instance_ids_subq = select(WfInstance.id).where(WfInstance.flow_definition_id == def_id)

    await query_db.execute(WfTodo.__table__.delete().where(WfTodo.instance_id.in_(instance_ids_subq)))
    await query_db.execute(WfInstanceLog.__table__.delete().where(WfInstanceLog.instance_id.in_(instance_ids_subq)))
    await query_db.execute(WfInstanceNode.__table__.delete().where(WfInstanceNode.instance_id.in_(instance_ids_subq)))
    await query_db.execute(WfInstance.__table__.delete().where(WfInstance.flow_definition_id == def_id))
    await query_db.execute(WfFlowNodeApprover.__table__.delete().where(WfFlowNodeApprover.flow_node_id.in_(node_ids_subq)))
    await query_db.execute(WfFlowTransition.__table__.delete().where(WfFlowTransition.from_node_id.in_(node_ids_subq)))
    await query_db.execute(WfFlowNode.__table__.delete().where(WfFlowNode.flow_definition_id == def_id))

    await query_db.delete(flow_def)
    await query_db.commit()
    logger.info('流程定义删除成功')
    return ResponseUtil.success(msg='删除成功')


@workflowController.post('/start')
@Log(title='流程管理', business_type=BusinessType.INSERT)
async def start_flow(
    request: Request,
    body: StartFlowRequest,
    query_db: AsyncSession = Depends(get_workflow_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    biz_type = body.biz_type
    biz_id = body.biz_id

    result = await query_db.execute(
        select(WfFlowDefinition)
        .where(WfFlowDefinition.biz_type == biz_type, WfFlowDefinition.is_active == True)
        .options(selectinload(WfFlowDefinition.nodes).selectinload(WfFlowNode.approvers))
    )
    flow_def = result.scalars().first()
    if not flow_def:
        return ResponseUtil.failure(msg=f'未找到业务类型 {biz_type} 对应的流程定义')

    start_node = None
    for n in flow_def.nodes:
        if n.node_type == 'start':
            start_node = n
            break
    if not start_node:
        return ResponseUtil.failure(msg='流程缺少开始节点')

    title = body.title or f'{flow_def.name}-{biz_id}'

    instance = WfInstance(
        flow_definition_id=flow_def.id,
        biz_type=biz_type,
        biz_id=str(biz_id),
        biz_data=body.biz_data,
        title=title,
        status='running',
        current_node_id=start_node.id,
        submitter_id=current_user.user.user_id,
    )
    query_db.add(instance)
    await query_db.flush()

    for n in flow_def.nodes:
        instance_node = WfInstanceNode(
            instance_id=instance.id,
            flow_node_id=n.id,
            status='pending' if n.node_type not in ('start', 'end') else 'approved',
        )
        query_db.add(instance_node)

    log = WfInstanceLog(
        instance_id=instance.id,
        action='submit',
        operator_id=current_user.user.user_id,
        instance_node_id=start_node.id,
    )
    query_db.add(log)

    approve_nodes = [n for n in flow_def.nodes if n.node_type == 'approve']
    if approve_nodes:
        first_approve = min(approve_nodes, key=lambda x: x.sort_order)
        instance.current_node_id = first_approve.id

        for approver_config in first_approve.approvers:
            assignee_ids = []
            if approver_config.approver_type == 'fixed_user' and approver_config.ref_id:
                assignee_ids.append(approver_config.ref_id)

            for assignee_id in assignee_ids:
                todo = WfTodo(
                    instance_id=instance.id,
                    instance_node_id=first_approve.id,
                    user_id=assignee_id,
                    biz_type=biz_type,
                    biz_id=str(biz_id),
                    title=title,
                    status='pending',
                )
                query_db.add(todo)

    await query_db.commit()
    logger.info('流程启动成功')
    return ResponseUtil.success(msg='流程已启动', data={'instance_id': instance.id})


@workflowController.post('/instances/{instance_id}/approve')
@Log(title='流程管理', business_type=BusinessType.UPDATE)
async def approve_flow(
    request: Request,
    instance_id: int,
    body: ApproveRequest,
    query_db: AsyncSession = Depends(get_workflow_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await query_db.execute(
        select(WfInstance).where(WfInstance.id == instance_id, WfInstance.status == 'running')
    )
    instance = result.scalars().first()
    if not instance:
        return ResponseUtil.failure(msg='流程实例不存在或已结束')

    todo_result = await query_db.execute(
        select(WfTodo).where(
            WfTodo.instance_id == instance_id,
            WfTodo.user_id == current_user.user.user_id,
            WfTodo.status == 'pending',
        )
    )
    todo = todo_result.scalars().first()
    if not todo:
        return ResponseUtil.failure(msg='您没有待办任务')

    todo.status = 'processed'
    todo.processed_at = datetime.utcnow()

    node_result = await query_db.execute(
        select(WfInstanceNode).where(
            WfInstanceNode.instance_id == instance_id,
            WfInstanceNode.flow_node_id == todo.instance_node_id,
        )
    )
    instance_node = node_result.scalars().first()
    if instance_node:
        instance_node.status = 'approved'
        instance_node.approver_user_id = current_user.user.user_id
        instance_node.approved_at = datetime.utcnow()
        instance_node.comment = body.comment

    log = WfInstanceLog(
        instance_id=instance_id,
        action='approve',
        operator_id=current_user.user.user_id,
        instance_node_id=todo.instance_node_id,
        comment=body.comment,
    )
    query_db.add(log)

    flow_def_result = await query_db.execute(
        select(WfFlowDefinition)
        .where(WfFlowDefinition.id == instance.flow_definition_id)
        .options(selectinload(WfFlowDefinition.nodes))
    )
    flow_def = flow_def_result.scalars().first()

    if flow_def:
        current_node = None
        for n in flow_def.nodes:
            if n.id == instance.current_node_id:
                current_node = n
                break

        if current_node:
            t_result = await query_db.execute(
                select(WfFlowTransition).where(WfFlowTransition.from_node_id == current_node.id)
            )
            transition = t_result.scalars().first()

            if transition:
                next_node_result = await query_db.execute(
                    select(WfFlowNode).where(WfFlowNode.id == transition.to_node_id)
                )
                next_node = next_node_result.scalars().first()

                if next_node and next_node.node_type == 'end':
                    instance.status = 'approved'
                    instance.completed_at = datetime.utcnow()
                    instance.current_node_id = next_node.id
                elif next_node:
                    instance.current_node_id = next_node.id
                    next_approvers_result = await query_db.execute(
                        select(WfFlowNodeApprover).where(WfFlowNodeApprover.flow_node_id == next_node.id)
                    )
                    for approver in next_approvers_result.scalars().all():
                        if approver.approver_type == 'fixed_user' and approver.ref_id:
                            todo = WfTodo(
                                instance_id=instance_id,
                                instance_node_id=next_node.id,
                                user_id=approver.ref_id,
                                biz_type=instance.biz_type,
                                biz_id=instance.biz_id,
                                title=instance.title,
                                status='pending',
                            )
                            query_db.add(todo)

    await query_db.commit()
    logger.info('审批通过')
    return ResponseUtil.success(msg='审批通过')


@workflowController.post('/instances/{instance_id}/reject')
@Log(title='流程管理', business_type=BusinessType.UPDATE)
async def reject_flow(
    request: Request,
    instance_id: int,
    body: RejectRequest,
    query_db: AsyncSession = Depends(get_workflow_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await query_db.execute(
        select(WfInstance).where(WfInstance.id == instance_id, WfInstance.status == 'running')
    )
    instance = result.scalars().first()
    if not instance:
        return ResponseUtil.failure(msg='流程实例不存在或已结束')

    todo_result = await query_db.execute(
        select(WfTodo).where(
            WfTodo.instance_id == instance_id,
            WfTodo.user_id == current_user.user.user_id,
            WfTodo.status == 'pending',
        )
    )
    todo = todo_result.scalars().first()
    if not todo:
        return ResponseUtil.failure(msg='您没有待办任务')

    todo.status = 'processed'
    todo.processed_at = datetime.utcnow()

    instance.status = 'rejected'
    instance.completed_at = datetime.utcnow()

    log = WfInstanceLog(
        instance_id=instance_id,
        action='reject',
        operator_id=current_user.user.user_id,
        instance_node_id=todo.instance_node_id,
        comment=body.comment,
    )
    query_db.add(log)

    pending_todos = await query_db.execute(
        select(WfTodo).where(
            WfTodo.instance_id == instance_id,
            WfTodo.status == 'pending',
        )
    )
    for t in pending_todos.scalars().all():
        t.status = 'processed'

    await query_db.commit()
    logger.info('审批驳回')
    return ResponseUtil.success(msg='已驳回')


@workflowController.post('/instances/{instance_id}/cancel')
@Log(title='流程管理', business_type=BusinessType.UPDATE)
async def cancel_flow(
    request: Request,
    instance_id: int,
    query_db: AsyncSession = Depends(get_workflow_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    result = await query_db.execute(
        select(WfInstance).where(WfInstance.id == instance_id, WfInstance.status == 'running')
    )
    instance = result.scalars().first()
    if not instance:
        return ResponseUtil.failure(msg='流程实例不存在或已结束')

    if instance.submitter_id != current_user.user.user_id:
        return ResponseUtil.failure(msg='只有提交人才能撤回')

    instance.status = 'cancelled'
    instance.completed_at = datetime.utcnow()

    log = WfInstanceLog(
        instance_id=instance_id,
        action='cancel',
        operator_id=current_user.user.user_id,
        comment='提交人撤回',
    )
    query_db.add(log)

    pending_todos = await query_db.execute(
        select(WfTodo).where(
            WfTodo.instance_id == instance_id,
            WfTodo.status == 'pending',
        )
    )
    for t in pending_todos.scalars().all():
        t.status = 'processed'

    await query_db.commit()
    logger.info('流程已撤回')
    return ResponseUtil.success(msg='已撤回')


@workflowController.get('/instances/{instance_id}')
async def get_instance(
    request: Request,
    instance_id: int,
    query_db: AsyncSession = Depends(get_workflow_db),
):
    result = await query_db.execute(select(WfInstance).where(WfInstance.id == instance_id))
    instance = result.scalars().first()
    if not instance:
        return ResponseUtil.failure(msg='流程实例不存在')

    logs_result = await query_db.execute(
        select(WfInstanceLog).where(WfInstanceLog.instance_id == instance_id).order_by(WfInstanceLog.created_at)
    )
    logs = logs_result.scalars().all()

    data = {
        'id': instance.id,
        'flow_definition_id': instance.flow_definition_id,
        'biz_type': instance.biz_type,
        'biz_id': instance.biz_id,
        'biz_data': instance.biz_data,
        'title': instance.title,
        'status': instance.status,
        'current_node_id': instance.current_node_id,
        'submitter_id': instance.submitter_id,
        'submitted_at': instance.submitted_at.isoformat() if instance.submitted_at else None,
        'completed_at': instance.completed_at.isoformat() if instance.completed_at else None,
        'logs': [
            {
                'id': l.id,
                'action': l.action,
                'operator_id': l.operator_id,
                'instance_node_id': l.instance_node_id,
                'comment': l.comment,
                'created_at': l.created_at.isoformat() if l.created_at else None,
            }
            for l in logs
        ],
    }
    return ResponseUtil.success(data=data)


@workflowController.get('/instances/{instance_id}/logs')
async def get_instance_logs(
    request: Request,
    instance_id: int,
    query_db: AsyncSession = Depends(get_workflow_db),
):
    logs_result = await query_db.execute(
        select(WfInstanceLog).where(WfInstanceLog.instance_id == instance_id).order_by(WfInstanceLog.created_at)
    )
    logs = logs_result.scalars().all()

    data = [
        {
            'id': l.id,
            'action': l.action,
            'operator_id': l.operator_id,
            'instance_node_id': l.instance_node_id,
            'comment': l.comment,
            'created_at': l.created_at.isoformat() if l.created_at else None,
        }
        for l in logs
    ]
    return ResponseUtil.success(data=data)


@workflowController.get('/todo')
async def get_user_todos(
    request: Request,
    query_db: AsyncSession = Depends(get_workflow_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    todos_result = await query_db.execute(
        select(WfTodo)
        .where(WfTodo.user_id == current_user.user.user_id, WfTodo.status == 'pending')
        .order_by(WfTodo.created_at.desc())
    )
    todos = todos_result.scalars().all()

    data = []
    for todo in todos:
        instance_result = await query_db.execute(
            select(WfInstance).where(WfInstance.id == todo.instance_id)
        )
        instance = instance_result.scalars().first()

        data.append({
            'id': todo.id,
            'instance_id': todo.instance_id,
            'instance_node_id': todo.instance_node_id,
            'user_id': todo.user_id,
            'status': todo.status,
            'created_at': todo.created_at.isoformat() if todo.created_at else None,
            'instance': {
                'title': instance.title if instance else None,
                'biz_type': instance.biz_type if instance else None,
                'biz_id': instance.biz_id if instance else None,
                'status': instance.status if instance else None,
            } if instance else None,
        })

    return ResponseUtil.success(data=data)


@workflowController.get('/done')
async def get_user_dones(
    request: Request,
    query_db: AsyncSession = Depends(get_workflow_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    todos_result = await query_db.execute(
        select(WfTodo)
        .where(WfTodo.user_id == current_user.user.user_id, WfTodo.status != 'pending')
        .order_by(WfTodo.processed_at.desc())
    )
    todos = todos_result.scalars().all()

    data = []
    for todo in todos:
        instance_result = await query_db.execute(
            select(WfInstance).where(WfInstance.id == todo.instance_id)
        )
        instance = instance_result.scalars().first()

        data.append({
            'id': todo.id,
            'instance_id': todo.instance_id,
            'instance_node_id': todo.instance_node_id,
            'user_id': todo.user_id,
            'status': todo.status,
            'created_at': todo.created_at.isoformat() if todo.created_at else None,
            'processed_at': todo.processed_at.isoformat() if todo.processed_at else None,
            'instance': {
                'title': instance.title if instance else None,
                'biz_type': instance.biz_type if instance else None,
                'biz_id': instance.biz_id if instance else None,
                'status': instance.status if instance else None,
            } if instance else None,
        })

    return ResponseUtil.success(data=data)
