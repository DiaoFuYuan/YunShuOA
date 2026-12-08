from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..core.database import get_workflow_db
from ..models.user import User
from ..schemas.workflow import (
    WfFlowDefinition,
    WfFlowDefinitionCreate,
    WfFlowDefinitionUpdate,
)
from ..services.auth_service import get_current_user
from ..services.workflow_service import WorkflowService

router = APIRouter(
    prefix="/workflow",
    tags=["workflow"],
    responses={404: {"description": "Not found"}},
)


@router.get("/definitions", response_model=List[WfFlowDefinition])
def list_flow_definitions(
    biz_type: Optional[str] = None,
    is_active: Optional[bool] = None,
    skip: int = 0,
    limit: int = 100,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    return WorkflowService.get_flow_definitions(db, biz_type, is_active, skip, limit)


@router.get("/definitions/{flow_id}", response_model=WfFlowDefinition)
def get_flow_definition(
    flow_id: int,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    flow_def = WorkflowService.get_flow_definition(db, flow_id)
    if not flow_def:
        raise HTTPException(status_code=404, detail="Flow definition not found")
    return flow_def


@router.post("/definitions", response_model=WfFlowDefinition)
def create_flow_definition(
    payload: WfFlowDefinitionCreate,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    try:
        return WorkflowService.create_flow_definition(
            db, payload.model_dump(), created_by=current_user.id
        )
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/definitions/{flow_id}", response_model=WfFlowDefinition)
def update_flow_definition(
    flow_id: int,
    payload: WfFlowDefinitionUpdate,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    try:
        flow_def = WorkflowService.update_flow_definition(
            db, flow_id, payload.model_dump(exclude_unset=True)
        )
        if not flow_def:
            raise HTTPException(status_code=404, detail="Flow definition not found")
        return flow_def
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/definitions/{flow_id}")
def delete_flow_definition(
    flow_id: int,
    db: Session = Depends(get_workflow_db),
    current_user: User = Depends(get_current_user),
):
    try:
        ok = WorkflowService.delete_flow_definition(db, flow_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Flow definition not found")
        return {"message": "Flow definition deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
