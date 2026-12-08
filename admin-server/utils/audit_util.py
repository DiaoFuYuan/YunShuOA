"""
审计日志工具

提供敏感字段过滤和审计事件记录功能。
确保日志中不包含密码、验证码答案、ticket、Token、私钥等敏感数据。
"""
import copy
import json
from typing import Any, Dict, List, Optional

from utils.log_util import logger

# ── 敏感字段黑名单 ──
# 这些字段在任何日志输出中都会被替换为 [REDACTED]
SENSITIVE_FIELDS = {
    'password',
    'password_cipher',
    'old_password',
    'new_password',
    'confirm_password',
    'code',           # 验证码
    'captcha_ticket',
    'captcha_answer',
    'captcha_coordinates',
    'ticket',
    'token',
    'access_token',
    'refresh_token',
    'session_id',
    'secret',
    'totp_secret',
    'totp_key',
    'recovery_code',
    'recovery_codes',
    'private_key',
    'rsa_private_key',
    'kid',
    'nonce',
    'signature',
    'client_nonce',
    'points',         # 点击坐标
    'answer',
    'jwt',
    'bearer_token',
    'authorization',
    'cookie',
    'set-cookie',
    'x-signature',
    'x-nonce',
}


class AuditSanitizer:
    """
    审计数据清理器

    递归清理 dict/list 中的敏感字段，替换为 [REDACTED]。
    """

    @staticmethod
    def sanitize(data: Any, depth: int = 0, max_depth: int = 10) -> Any:
        """
        递归清理敏感数据。

        Args:
            data: 待清理的数据（dict/list/str）
            depth: 当前递归深度
            max_depth: 最大递归深度

        Returns:
            清理后的数据
        """
        if depth > max_depth:
            return '[MAX_DEPTH]'

        if isinstance(data, dict):
            result = {}
            for key, value in data.items():
                lower_key = key.lower().replace('-', '_').replace(' ', '_')
                # 精确匹配 + 后缀匹配（处理 x-signature, x-nonce 等前缀变体）
                is_sensitive = lower_key in SENSITIVE_FIELDS
                if not is_sensitive:
                    for sensitive_field in SENSITIVE_FIELDS:
                        if lower_key.endswith(f'_{sensitive_field}') or lower_key == sensitive_field:
                            is_sensitive = True
                            break
                if is_sensitive:
                    result[key] = '[REDACTED]'
                else:
                    result[key] = AuditSanitizer.sanitize(value, depth + 1, max_depth)
            return result
        elif isinstance(data, list):
            return [AuditSanitizer.sanitize(item, depth + 1, max_depth) for item in data]
        elif isinstance(data, str):
            # 检查字符串是否可能是 JWT token（三段 base64）
            if data.count('.') == 2 and len(data) > 50:
                parts = data.split('.')
                if all(len(p) > 10 for p in parts):
                    return '[REDACTED_TOKEN]'
            return data
        return data

    @staticmethod
    def sanitize_for_log(data: Any) -> str:
        """
        清理并序列化为日志安全的 JSON 字符串。
        """
        sanitized = AuditSanitizer.sanitize(data)
        try:
            return json.dumps(sanitized, ensure_ascii=False, default=str)
        except Exception:
            return str(sanitized)


def audit_log(
    event_type: str,
    user_id: Optional[int] = None,
    user_name: Optional[str] = None,
    ip: Optional[str] = None,
    detail: Optional[Dict[str, Any]] = None,
    success: bool = True,
    error_msg: Optional[str] = None,
):
    """
    记录审计事件。

    通过 logger 输出结构化 JSON，后续可扩展写入数据库。

    Args:
        event_type: 事件类型（LOGIN_SUCCESS, LOGIN_FAILURE, CAPTCHA_FAILURE, etc.）
        user_id: 用户 ID
        user_name: 用户名
        ip: 客户端 IP
        detail: 附加详情（会自动清理敏感字段）
        success: 操作是否成功
        error_msg: 错误消息（如有）
    """
    sanitized_detail = AuditSanitizer.sanitize(detail or {})

    audit_entry = json.dumps({
        'event': event_type,
        'user_id': user_id,
        'user_name': user_name,
        'ip': ip,
        'success': success,
        'error': error_msg or '',
        'detail': sanitized_detail,
    }, ensure_ascii=False, default=str)

    if success:
        logger.info(f'AUDIT | {audit_entry}')
    else:
        logger.warning(f'AUDIT | {audit_entry}')
