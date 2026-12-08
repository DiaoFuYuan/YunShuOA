from typing import Any, Dict, List, Optional

from sqlalchemy import and_
from sqlalchemy.orm import Session

from ..models.workflow import (
    WfFlowDefinition,
    WfFlowNode,
    WfFlowNodeApprover,
)


class WorkflowService:
    @staticmethod
    def get_flow_definitions(
        db: Session,
        biz_type: Optional[str] = None,
        is_active: Optional[bool] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[WfFlowDefinition]:
        query = db.query(WfFlowDefinition)
        if biz_type:
            query = query.filter(WfFlowDefinition.biz_type == biz_type)
        if is_active is not None:
            query = query.filter(WfFlowDefinition.is_active == is_active)
        return query.order_by(WfFlowDefinition.id.desc()).offset(skip).limit(limit).all()

    @staticmethod
    def get_flow_definition(db: Session, flow_id: int) -> Optional[WfFlowDefinition]:
        return db.query(WfFlowDefinition).filter(WfFlowDefinition.id == flow_id).first()

    @staticmethod
    def get_active_flow_definition(db: Session, biz_type: str) -> Optional[WfFlowDefinition]:
        return (
            db.query(WfFlowDefinition)
            .filter(
                and_(
                    WfFlowDefinition.biz_type == biz_type,
                    WfFlowDefinition.is_active == True,
                )
            )
            .order_by(WfFlowDefinition.version.desc())
            .first()
        )

    @staticmethod
    def create_flow_definition(
        db: Session,
        data: Dict[str, Any],
        created_by: Optional[int] = None,
    ) -> WfFlowDefinition:
        nodes_data = data.pop("nodes", [])
        flow_def = WfFlowDefinition(**data, created_by=created_by)
        db.add(flow_def)
        db.flush()

        for node_data in nodes_data:
            approvers_data = node_data.pop("approvers", [])
            node = WfFlowNode(**node_data, flow_definition_id=flow_def.id)
            db.add(node)
            db.flush()

            for approver_data in approvers_data:
                approver = WfFlowNodeApprover(**approver_data, flow_node_id=node.id)
                db.add(approver)

        db.commit()
        db.refresh(flow_def)
        return flow_def

    @staticmethod
    def update_flow_definition(
        db: Session,
        flow_id: int,
        data: Dict[str, Any],
    ) -> Optional[WfFlowDefinition]:
        flow_def = db.query(WfFlowDefinition).filter(WfFlowDefinition.id == flow_id).first()
        if not flow_def:
            return None
        for key, value in data.items():
            setattr(flow_def, key, value)
        db.commit()
        db.refresh(flow_def)
        return flow_def

    @staticmethod
    def delete_flow_definition(db: Session, flow_id: int) -> bool:
        flow_def = db.query(WfFlowDefinition).filter(WfFlowDefinition.id == flow_id).first()
        if not flow_def:
            return False
        db.delete(flow_def)
        db.commit()
        return True
