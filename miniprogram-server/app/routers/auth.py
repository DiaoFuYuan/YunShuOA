from sqlalchemy.orm import Session
from fastapi import APIRouter, Depends, File, Header, HTTPException, Request, UploadFile

from ..core.database import get_shared_db as get_db
from ..core.user_roles import is_super_admin_user
from ..models.user import User
from ..schemas.auth import (
    AuthResponse,
    ChallengeResponse,
    ChangePasswordRequest,
    PhoneCodeLoginRequest,
    PhoneLoginRequest,
    PublicKeyResponse,
    SendSmsRequest,
    SysUserListResponse,
    TokenRefreshRequest,
    UpdateProfileRequest,
    UserProfile,
    WeChatLoginRequest,
    WeChatPhoneLoginRequest,
)
from ..services.auth_service import (
    build_user_profile,
    change_password as change_password_service,
    create_challenge as create_challenge_service,
    force_logout as force_logout_service,
    get_current_user,
    get_online_count as get_online_count_service,
    get_public_key_info,
    list_all_users as list_all_users_service,
    logout as logout_service,
    phone_code_login as phone_code_login_service,
    phone_login as phone_login_service,
    refresh_token_endpoint as refresh_token_service,
    send_code as send_code_service,
    update_profile as update_profile_service,
    update_avatar_upload as update_avatar_upload_service,
    wechat_login as wechat_login_service,
    wechat_phone_login as wechat_phone_login_service,
)


router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/challenge", response_model=ChallengeResponse)
async def create_challenge(request: Request):
    """获取一次性挑战令牌（Challenge-Response 机制）

    前端在每个敏感操作（登录/发验证码）前调用此接口获取 challenge，
    后续请求携带 challenge_id 和 nonce，服务端校验一次性消费和时效。

    安全目标：替代前端固定 SIGNATURE_SECRET_KEY，反编译后无长期有效伪造凭据。
    """
    return await create_challenge_service(request)


@router.get("/publickey", response_model=PublicKeyResponse)
async def get_public_key():
    """获取 RSA 公钥（用于前端加密敏感字段如密码）

    返回包含 kid、public_key(PEM)、alg(RSA-OAEP-256)、expires_at。
    前端使用此公钥加密密码后，通过 POST /auth/phone/login 的
    password_cipher + kid 字段提交密文。

    安全目标：抓包看不到明文密码，替代前端固定 AES Key/IV。
    """
    return get_public_key_info()


@router.post("/send-code")
async def send_code(
    payload: SendSmsRequest, request: Request, db: Session = Depends(get_db)
):
    return await send_code_service(payload, request, db)


@router.post("/phone/code-login", response_model=AuthResponse)
async def phone_code_login(
    request: Request, payload: PhoneCodeLoginRequest, db: Session = Depends(get_db)
):
    return await phone_code_login_service(request, payload, db)


@router.post("/wechat/phone-login", response_model=AuthResponse)
async def wechat_phone_login(
    request: Request, payload: WeChatPhoneLoginRequest, db: Session = Depends(get_db)
):
    return await wechat_phone_login_service(request, payload, db)


@router.post("/phone/login", response_model=AuthResponse)
async def phone_login(
    request: Request, payload: PhoneLoginRequest, db: Session = Depends(get_db)
):
    return await phone_login_service(request, payload, db)


@router.post("/wechat/login", response_model=AuthResponse)
async def wechat_login(
    request: Request, payload: WeChatLoginRequest, db: Session = Depends(get_db)
):
    return await wechat_login_service(request, payload, db)


@router.get("/me", response_model=UserProfile)
async def get_me(user: User = Depends(get_current_user)):
    return build_user_profile(user)


@router.get("/ping")
async def ping(user: User = Depends(get_current_user)):
    return {"success": True}


@router.get("/users", response_model=SysUserListResponse)
def list_all_users(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    # 安全（2026-12-05 H1）：全量用户清单含手机号/邮箱/角色/登录 IP/openid，
    # 仅「超级管理员 / 系统管理员」可读。
    # WHY 不用 user_type：Dash 默认值是 '0'（含义「系统用户」），
    # 库里没有任何 '00'，旧判定等于对所有人放行。
    if not is_super_admin_user(user):
        raise HTTPException(
            status_code=403,
            detail="权限不足：仅管理员可查询用户列表",
        )
    return list_all_users_service(db)


@router.put("/update", response_model=UserProfile)
def update_profile(
    payload: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return update_profile_service(payload, user, db)


@router.post("/avatar", response_model=UserProfile)
async def upload_avatar(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return await update_avatar_upload_service(file, user, db)


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return await change_password_service(payload, user, db)


@router.post("/refresh", response_model=AuthResponse)
async def refresh_token_endpoint(
    payload: TokenRefreshRequest, request: Request, db: Session = Depends(get_db)
):
    return await refresh_token_service(payload, request, db)


@router.post("/logout")
async def logout(
    authorization: str | None = Header(default=None), db: Session = Depends(get_db)
):
    return await logout_service(authorization, db)


@router.post("/force-logout")
async def force_logout(
    request: Request,
    payload: dict,
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
    db: Session = Depends(get_db),
):
    return await force_logout_service(request, payload, x_internal_token, db)


@router.get("/online/count")
async def get_online_count(user: User = Depends(get_current_user)):
    return await get_online_count_service()
