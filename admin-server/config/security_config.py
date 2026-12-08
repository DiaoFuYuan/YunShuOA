"""
安全配置常量

集中管理登录安全、限流、验证码、MFA、会话等安全参数。
所有可信判断在服务端完成，前端不可绕过。
"""
from typing import List

# =============================================================================
# 登录限流配置
# =============================================================================

# 账号维度：同一账号在窗口期内最多失败次数
ACCOUNT_FAILURE_THRESHOLD: int = 5
ACCOUNT_FAILURE_WINDOW_SECONDS: int = 300   # 5 分钟窗口
ACCOUNT_BLOCK_BASE_SECONDS: int = 900        # 基础封禁 15 分钟
ACCOUNT_BLOCK_MAX_SECONDS: int = 3600        # 指数退避最大封禁 1 小时

# IP+账号组合维度
IP_ACCOUNT_FAILURE_THRESHOLD: int = 5
IP_ACCOUNT_FAILURE_WINDOW_SECONDS: int = 300
IP_ACCOUNT_BLOCK_BASE_SECONDS: int = 900

# IP 全局维度（防止单 IP 大规模撞库）
IP_GLOBAL_THRESHOLD: int = 30
IP_GLOBAL_WINDOW_SECONDS: int = 300
IP_GLOBAL_BLOCK_SECONDS: int = 900

# =============================================================================
# 验证码配置
# =============================================================================

# 点击验证码容差（像素），按原始图片尺寸换算
CAPTCHA_TOLERANCE_PX: int = 25

# 每个挑战最多验证尝试次数，达到后立即销毁
CAPTCHA_VERIFY_MAX_ATTEMPTS: int = 3

# Redis TTL
CHALLENGE_TTL_SECONDS: int = 120     # 挑战有效期
TICKET_TTL_SECONDS: int = 120        # 票据有效期

# 验证码图片尺寸
CAPTCHA_IMAGE_WIDTH: int = 400
CAPTCHA_IMAGE_HEIGHT: int = 200

# 验证码字符数量
CAPTCHA_CHAR_COUNT_MIN: int = 3
CAPTCHA_CHAR_COUNT_MAX: int = 5

# 验证码字符旋转角度范围（度）
CAPTCHA_ROTATION_MIN: int = -30
CAPTCHA_ROTATION_MAX: int = 30

# 验证码接口频率限制（每 IP 每分钟）
CAPTCHA_IMAGE_RATE_LIMIT: int = 10
CAPTCHA_VERIFY_RATE_LIMIT: int = 20

# =============================================================================
# 滑动拼图验证码配置
# =============================================================================

# 拼图块形状边长（像素，含右侧凸起）
SLIDE_PIECE_SIZE: int = 56

# 水平对齐容差（像素），按原始图片尺寸换算
SLIDE_TOLERANCE_PX: int = 7

# 拖动轨迹校验参数
SLIDE_TRACK_MIN_POINTS: int = 4              # 最少采样点
SLIDE_TRACK_MIN_DURATION_MS: int = 200       # 最短拖动时长（低于即判为脚本）
SLIDE_TRACK_MAX_DURATION_MS: int = 60_000    # 最长拖动时长（超时判为无效）

# 验证码模式：slide_puzzle（滑动拼图）| click_order（顺序点击）
# 通过环境变量 CAPTCHA_MODE 切换，未设置时默认使用滑动拼图。
DEFAULT_CAPTCHA_MODE: str = 'slide_puzzle'
SUPPORTED_CAPTCHA_MODES: tuple = ('slide_puzzle', 'click_order')


def get_captcha_mode() -> str:
    """
    读取当前验证码模式。

    在请求期读取 os.environ，确保 .env.* 已由 config/env.py 加载完毕。
    非法取值回落到默认模式，避免配置写错导致登录不可用。
    """
    import os

    mode = (os.getenv('CAPTCHA_MODE') or '').strip().lower()
    if mode not in SUPPORTED_CAPTCHA_MODES:
        return DEFAULT_CAPTCHA_MODE
    return mode

# =============================================================================
# MFA 配置
# =============================================================================

MFA_TRANSACTION_TTL_SECONDS: int = 300    # MFA 事务 5 分钟过期
MFA_MAX_ATTEMPTS: int = 5                 # 同一事务最多失败次数
TOTP_WINDOW: int = 1                      # TOTP 前后各允许 1 个时间窗口
TOTP_DIGITS: int = 6                      # TOTP 验证码位数
TOTP_INTERVAL: int = 30                   # TOTP 时间步长（秒）
RECOVERY_CODE_COUNT: int = 8              # 恢复码数量
RECOVERY_CODE_LENGTH: int = 10            # 每个恢复码长度

# =============================================================================
# 会话安全配置
# =============================================================================

SESSION_ID_BYTES: int = 32                # 会话 ID 随机字节数
SESSION_IDLE_SECONDS: int = 1800          # 30 分钟无操作过期
SESSION_ABSOLUTE_SECONDS: int = 28800     # 8 小时绝对过期
SESSION_COOKIE_NAME: str = "__Host-dash_session"

# =============================================================================
# 网络层安全
# =============================================================================

# 可信反向代理 CIDR（必须精确配置，不能使用整个私有 IP 段！）
# 只有 request.client.host 命中以下 IP/CIDR 时，才信任 X-Forwarded-For / X-Real-IP。
# 示例：TRUSTED_PROXY_CIDRS = ["203.0.113.11/32", "203.0.113.12/32", "203.0.113.0/28"]
# 生产环境必须根据实际 Nginx/CDN 部署地址逐 IP 配置，严禁使用 10.0.0.0/8 等宽泛网段。
TRUSTED_PROXY_CIDRS: List[str] = [
    # 开发环境本地回环（仅 dev 环境可用，prod 环境由运维部署时覆盖）
    "127.0.0.1/32",
]

# 多级代理时的可信代理链（链中所有 IP 必须都在 TRUSTED_PROXY_CIDRS 中）
# 如果有多级代理（如 CDN → Nginx → App），按从外到内顺序配置
TRUSTED_PROXY_CHAIN_DEPTH: int = 1

# =============================================================================
# Redis 安全配置
# =============================================================================

# 强制要求 Redis Lua 脚本支持（生产环境必须为 True）
# 关闭后回退到 GET+DELETE（不安全，仅用于 fakeredis 测试环境）
REDIS_REQUIRE_LUA: bool = True

# Redis 不可用时安全失败（True=拒绝登录，False=降级放行）
REDIS_FAIL_CLOSED: bool = True

# =============================================================================
# 密码安全
# =============================================================================

# 密码最小长度
PASSWORD_MIN_LENGTH: int = 8
# bcrypt rounds（通过 passlib 默认值）
# 生产环境建议切换到 Argon2id（需评估依赖兼容性）
