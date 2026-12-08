import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..core.database import get_shared_db as get_db
from ..models.user import User
from ..services.apps_service import (
    get_user_app_list as get_user_app_list_service,
)
from ..services.auth_service import get_optional_current_user


router = APIRouter(prefix="/apps", tags=["apps"])


@router.get("/list")
def get_user_app_list(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    result = get_user_app_list_service(db, current_user)
    return Response(
        content=json.dumps(result, ensure_ascii=False),
        media_type="application/json",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate, private",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


@router.post("/authorize")
def toggle_app_authorization():
    """应用授权仅由管理后台控制，小程序端不可自行开关"""
    from fastapi.responses import JSONResponse
    return JSONResponse(
        status_code=403,
        content={"msg": "应用授权仅由管理后台控制，请联系管理员"},
    )
