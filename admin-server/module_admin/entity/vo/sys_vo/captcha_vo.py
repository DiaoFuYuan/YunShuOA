"""
验证码相关 VO 模型

包含点击验证码挑战、验证请求、票据响应的 Pydantic 模型。
"""
from pydantic import BaseModel, Field, model_validator
from typing import List, Optional


class ClickPoint(BaseModel):
    """单个点击坐标（归一化 [0, 1]）"""
    x: float = Field(..., ge=0.0, le=1.0, description='归一化 X 坐标')
    y: float = Field(..., ge=0.0, le=1.0, description='归一化 Y 坐标')
    order: int = Field(..., ge=1, le=10, description='点击顺序（从 1 开始）')


class TrackPoint(BaseModel):
    """拖动轨迹采样点"""
    x: float = Field(..., description='指针 X 坐标（页面坐标 px）')
    y: float = Field(..., description='指针 Y 坐标（页面坐标 px）')
    t: float = Field(..., description='时间戳（毫秒，单调递增）')


class CaptchaChallengeResponse(BaseModel):
    """GET /captchaImage 响应"""
    captcha_enabled: bool = Field(description='是否启用验证码')
    forget_enabled: bool = Field(default=False, description='是否启用忘记密码')
    register_enabled: bool = Field(default=False, description='是否启用注册')
    captcha_type: str = Field(default='slide_puzzle', description='验证码类型')
    challenge_id: str = Field(description='挑战 ID（至少 128 bit 安全随机数）')
    uuid: str = Field(description='兼容旧版 uuid（同 challenge_id）')
    img: str = Field(description='Base64 PNG 图片（不含 data URL 前缀）')
    prompt: List[str] = Field(default_factory=list, description='点击提示字符列表（仅 click_order）')
    slider: Optional[str] = Field(default=None, description='Base64 PNG 拼图块（仅 slide_puzzle）')
    slider_y: Optional[float] = Field(default=None, description='拼图块上边界归一化坐标（仅 slide_puzzle）')
    slider_ratio: Optional[float] = Field(default=None, description='拼图块边长 / 图片宽度（仅 slide_puzzle）')
    expires_in: int = Field(default=120, description='有效期（秒）')


class CaptchaVerifyRequest(BaseModel):
    """
    POST /captcha/verify 请求体

    - click_order：提交 points[]
    - slide_puzzle：提交 offset + track[]
    """
    challenge_id: str = Field(..., min_length=16, description='挑战 ID')
    client_nonce: Optional[str] = Field(default=None, min_length=8, max_length=64, description='客户端随机数')

    # click_order
    points: Optional[List[ClickPoint]] = Field(default=None, description='点击坐标列表')

    # slide_puzzle
    offset: Optional[float] = Field(default=None, description='拖动距离（归一化到图片宽度）')
    track: Optional[List[TrackPoint]] = Field(default=None, description='拖动轨迹采样点')

    @model_validator(mode='after')
    def validate_payload(self) -> 'CaptchaVerifyRequest':
        """校验 points 顺序连续；或 offset + track 结构合法。"""
        if self.points is not None:
            if len(self.points) < 1 or len(self.points) > 10:
                raise ValueError('points 数量非法')
            orders = sorted([p.order for p in self.points])
            expected = list(range(1, len(orders) + 1))
            if orders != expected:
                raise ValueError('points order 必须从 1 开始连续')
            return self

        if self.offset is None:
            raise ValueError('缺少验证数据')
        if self.offset < 0 or self.offset > 1:
            raise ValueError('offset 超出范围')
        if self.track is None or len(self.track) < 1:
            raise ValueError('缺少拖动轨迹')
        if len(self.track) > 500:
            raise ValueError('拖动轨迹过长')
        return self


class CaptchaTicketResponse(BaseModel):
    """验证成功后返回的票据"""
    captcha_ticket: str = Field(description='一次性验证票据')
    expires_in: int = Field(default=120, description='有效期（秒）')
