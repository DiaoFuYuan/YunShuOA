"""
MFA 相关 VO 模型

包含 MFA 事务、WebAuthn、TOTP、恢复码的 Pydantic 模型。
"""
from pydantic import BaseModel, Field
from typing import List, Optional


class MfaRequiredResponse(BaseModel):
    """密码验证通过但需要 MFA 时的响应（HTTP 202）"""
    mfa_required: bool = Field(default=True, description='是否需要 MFA')
    mfa_transaction_id: str = Field(description='MFA 事务 ID（一次性）')
    available_methods: List[str] = Field(description='可用的认证方式')
    expires_in: int = Field(default=300, description='事务有效期（秒）')


class TotpVerifyRequest(BaseModel):
    """TOTP 验证请求"""
    mfa_transaction_id: str = Field(..., min_length=16, description='MFA 事务 ID')
    code: str = Field(..., min_length=6, max_length=8, description='6 位 TOTP 动态码')


class RecoveryVerifyRequest(BaseModel):
    """恢复码验证请求"""
    mfa_transaction_id: str = Field(..., min_length=16, description='MFA 事务 ID')
    recovery_code: str = Field(..., min_length=8, description='恢复码')


class WebAuthnOptionsRequest(BaseModel):
    """WebAuthn 认证选项请求"""
    mfa_transaction_id: str = Field(..., min_length=16, description='MFA 事务 ID')


class WebAuthnVerifyRequest(BaseModel):
    """WebAuthn 验证请求"""
    mfa_transaction_id: str = Field(..., min_length=16, description='MFA 事务 ID')
    credential_id: str = Field(..., description='凭证 ID')
    client_data_json: str = Field(..., description='客户端数据 JSON')
    authenticator_data: str = Field(..., description='认证器数据')
    signature: str = Field(..., description='签名')


class MfaSetupResponse(BaseModel):
    """MFA 设置响应（包含 TOTP 密钥和恢复码）"""
    totp_secret: str = Field(description='TOTP 密钥（Base32）')
    totp_uri: str = Field(description='otpauth:// URI（用于生成二维码）')
    recovery_codes: List[str] = Field(description='恢复码列表（仅展示一次）')
