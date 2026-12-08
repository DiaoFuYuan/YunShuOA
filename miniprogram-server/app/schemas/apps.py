from pydantic import BaseModel


class AppAuthorizationRequest(BaseModel):
    """应用授权请求模型"""
    app_id: str
    authorized: bool
