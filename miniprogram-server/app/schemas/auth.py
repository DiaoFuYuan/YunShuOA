from pydantic import BaseModel
from typing import List, Optional
from datetime import datetime


class UserProfile(BaseModel):
    id: int
    username: Optional[str] = None
    phone: Optional[str] = None
    wechat_openid: Optional[str] = None
    avatar_url: Optional[str] = None
    nickname: Optional[str] = None
    department: Optional[str] = None
    real_name: Optional[str] = None
    name_pinyin: Optional[str] = None
    sex: Optional[str] = None
    email: Optional[str] = None
    login_date: Optional[datetime] = None
    # 安全：verify_code 已移除，验证码永不通过 UserProfile 返回
    # verify_code 仅通过短信发送 + Redis/DB 服务端暂存，消费后立即清除

    class Config:
        from_attributes = True


class AuthResponse(BaseModel):
    token: Optional[str] = None
    access_token: str
    refresh_token: str
    token_type: str = "Bearer"
    expires_in: int  # 秒
    # 会话级传输加密密钥（32 字节 hex），仅登录/刷新时下发，客户端只存内存
    enc_key: Optional[str] = None
    user: UserProfile


class TokenRefreshRequest(BaseModel):
    refresh_token: str
    device_id: Optional[str] = None


class PhoneLoginRequest(BaseModel):
    phone: str
    password: Optional[str] = None          # 明文密码（过渡期兼容，已废弃）
    # RSA 公钥加密字段（推荐，替代明文密码）
    password_cipher: Optional[str] = None    # RSA-OAEP-256 加密的密码（Base64）
    kid: Optional[str] = None               # 加密使用的公钥ID
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None
    # 安全字段：Challenge-Response 防重放
    challenge_id: Optional[str] = None
    nonce: Optional[str] = None


class WeChatLoginRequest(BaseModel):
    code: str
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None


class WeChatPhoneLoginRequest(BaseModel):
    code: str
    phone_code: str
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None


class UpdateProfileRequest(BaseModel):
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None
    real_name: Optional[str] = None
    department: Optional[str] = None
    phone: Optional[str] = None
    sex: Optional[str] = None
    email: Optional[str] = None
    login_date: Optional[datetime] = None


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


# ── Challenge-Response 安全机制（替代固定签名密钥） ──

class ChallengeResponse(BaseModel):
    """服务端下发的一次性挑战令牌"""
    challenge_id: str         # 挑战唯一ID（UUID4）
    nonce: str               # 随机数（16字节hex）
    expires_at: str           # 过期时间 ISO 8601


# ── RSA 公钥加密（替代前端固定 AES Key/IV）──

class PublicKeyResponse(BaseModel):
    """服务端下发的 RSA 公钥信息"""
    kid: str                  # 密钥ID，用于服务端识别使用哪个私钥解密
    public_key: str           # PEM 格式公钥
    alg: str = "RSA-OAEP-256" # 加密算法
    expires_at: Optional[str] = None  # 公钥过期时间 ISO 8601


class SendSmsRequest(BaseModel):
    phone: str
    # 安全字段：Challenge-Response 防重放（推荐，逐步替换 X-Signature header）
    challenge_id: Optional[str] = None
    nonce: Optional[str] = None


class PhoneCodeLoginRequest(BaseModel):
    phone: str
    verify_code: str
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None
    # 安全字段：Challenge-Response 防重放
    challenge_id: Optional[str] = None
    nonce: Optional[str] = None


class SysUserInfo(BaseModel):
    id: int
    dept_id: Optional[int] = None
    username: Optional[str] = None
    nickname: Optional[str] = None
    real_name: Optional[str] = None
    name_pinyin: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    sex: Optional[str] = None
    avatar_url: Optional[str] = None
    wechat_openid: Optional[str] = None
    department: Optional[str] = None
    user_type: Optional[str] = None
    status: Optional[str] = None
    del_flag: Optional[str] = None
    login_ip: Optional[str] = None
    login_date: Optional[datetime] = None
    create_by: Optional[str] = None
    created_at: Optional[datetime] = None
    update_by: Optional[str] = None
    updated_at: Optional[datetime] = None
    role_ids: List[int] = []
    role_names: List[str] = []
    roles: Optional[str] = None
    primary_role_id: Optional[int] = None
    primary_role_name: Optional[str] = None

    class Config:
        from_attributes = True


class SysUserListResponse(BaseModel):
    total: int
    items: List[SysUserInfo]
