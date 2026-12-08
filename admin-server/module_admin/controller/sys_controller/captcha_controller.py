"""
验证码控制器

GET  /api/sys/captchaImage  — 签发点击验证码挑战
POST /api/sys/captcha/verify — 核验点击坐标，返回一次性票据
"""
import secrets
from datetime import timedelta

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from config.enums import RedisInitKeyConfig
from config.security_config import CHALLENGE_TTL_SECONDS, get_captcha_mode
from module_admin.entity.vo.sys_vo.captcha_vo import (
    CaptchaChallengeResponse,
    CaptchaVerifyRequest,
    CaptchaTicketResponse,
)
from module_admin.service.sys_service.captcha_service import CaptchaService
from utils.response_util import ResponseUtil
from utils.log_util import logger
from utils.rate_limiter import RateLimiter, extract_client_ip

captchaController = APIRouter()


@captchaController.get('/captchaImage')
async def get_captcha_image(request: Request):
    """
    签发点击验证码挑战。

    服务端随机生成图片、字符、顺序、坐标、旋转和干扰元素。
    正确答案只保存在 Redis，TTL 120 秒。
    响应设置 Cache-Control: no-store。
    """
    # 读取配置标志
    captcha_enabled = (
        True
        if await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.account.captchaEnabled')
        == 'true'
        else False
    )
    forget_enabled = (
        True
        if await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.account.forgetUser') == 'true'
        else False
    )
    register_enabled = (
        True
        if await request.app.state.redis.get(f'{RedisInitKeyConfig.SYS_CONFIG.key}:sys.account.registerUser') == 'true'
        else False
    )

    # 频率限制
    client_ip = extract_client_ip(
        x_forwarded_for=request.headers.get('X-Forwarded-For'),
        x_real_ip=request.headers.get('X-Real-IP'),
        client_host=request.client.host if request.client else None,
    )
    blocked, retry = await RateLimiter.check_captcha_image_rate_limit(
        request.app.state.redis, client_ip
    )
    if blocked:
        return JSONResponse(
            content={'code': 429, 'msg': '请求过于频繁，请稍后再试', 'success': False},
            status_code=429,
            headers={'Retry-After': str(retry)},
        )

    # 生成挑战（按 CAPTCHA_MODE 选择滑动拼图或顺序点击）
    captcha_mode = get_captcha_mode()

    if captcha_mode == 'slide_puzzle':
        challenge = await CaptchaService.create_slide_challenge_service(
            request.app.state.redis,
        )
        challenge_id = challenge['challenge_id']
        logger.info(f'slide captcha challenge issued: id={challenge_id}')
        challenge_payload = CaptchaChallengeResponse(
            captcha_enabled=captcha_enabled,
            forget_enabled=forget_enabled,
            register_enabled=register_enabled,
            captcha_type='slide_puzzle',
            challenge_id=challenge_id,
            uuid=challenge_id,
            img=challenge['img'],
            slider=challenge['slider'],
            slider_y=challenge['slider_y'],
            slider_ratio=challenge['slider_ratio'],
            expires_in=challenge['expires_in'],
        )
    else:
        challenge = await CaptchaService.create_click_challenge_service(
            request.app.state.redis,
        )
        challenge_id = challenge['challenge_id']
        logger.info(f'captcha challenge issued: id={challenge_id}')
        challenge_payload = CaptchaChallengeResponse(
            captcha_enabled=captcha_enabled,
            forget_enabled=forget_enabled,
            register_enabled=register_enabled,
            captcha_type='click_order',
            challenge_id=challenge_id,
            uuid=challenge_id,
            img=challenge['img'],
            prompt=challenge['prompt'],
            expires_in=challenge['expires_in'],
        )

    # 构建响应（不含正确答案坐标）
    response = JSONResponse(
        content=challenge_payload.model_dump()
        | {'code': 200, 'msg': 'success', 'success': True},
        status_code=200,
    )

    # 安全头：禁止缓存验证码图片
    response.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate, private'
    response.headers['Pragma'] = 'no-cache'
    response.headers['Expires'] = '0'

    return response


@captchaController.post('/captcha/verify')
async def verify_captcha(request: Request, verify_req: CaptchaVerifyRequest):
    """
    核验点击坐标。

    接收 challenge_id + points[]，使用 Redis Lua 原子核验。
    每个挑战最多失败 3 次，之后立即销毁。
    成功后生成一次性 captcha_ticket。

    验证失败统一返回"验证失败"，不告知攻击者哪个点错误。
    """
    # 频率限制
    client_ip = extract_client_ip(
        x_forwarded_for=request.headers.get('X-Forwarded-For'),
        x_real_ip=request.headers.get('X-Real-IP'),
        client_host=request.client.host if request.client else None,
    )
    blocked, retry = await RateLimiter.check_captcha_verify_rate_limit(
        request.app.state.redis, client_ip
    )
    if blocked:
        return JSONResponse(
            content={'code': 429, 'msg': '请求过于频繁，请稍后再试', 'success': False},
            status_code=429,
            headers={'Retry-After': str(retry)},
        )

    # 提取 center 头部
    center = request.headers.get('X-Dash-Center', '')

    # 按提交内容选择校验分支：
    # - 提供 points → 顺序点击
    # - 提供 offset + track → 滑动拼图
    if verify_req.points:
        points = [p.model_dump() for p in verify_req.points]
        result = await CaptchaService.verify_click_challenge_service(
            redis=request.app.state.redis,
            challenge_id=verify_req.challenge_id,
            points=points,
            client_ip=client_ip,
            center=center,
        )
    else:
        track = [p.model_dump() for p in (verify_req.track or [])]
        result = await CaptchaService.verify_slide_challenge_service(
            redis=request.app.state.redis,
            challenge_id=verify_req.challenge_id,
            offset=float(verify_req.offset or 0.0),
            track=track,
            client_ip=client_ip,
            center=center,
        )

    return ResponseUtil.success(
        model_content=CaptchaTicketResponse(
            captcha_ticket=result['captcha_ticket'],
            expires_in=result['expires_in'],
        )
    )
