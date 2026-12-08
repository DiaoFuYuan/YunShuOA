"""
验证码模块服务层

实现一次性顺序点击验证码：
- 服务端随机生成图片、字符、坐标、旋转角度和干扰元素
- 正确答案只保存在 Redis，TTL 120 秒
- 使用 Redis Lua 脚本原子核验，每个挑战最多 3 次失败
- 核验成功后生成一次性 captcha_ticket

前端只负责展示挑战和采集点击坐标，不能生成题目、保存答案或判断结果。
"""
import hashlib
import json
import secrets
import time
from typing import Optional, Tuple

from redis import asyncio as aioredis

from config.enums import RedisInitKeyConfig
from config.security_config import (
    CHALLENGE_TTL_SECONDS,
    TICKET_TTL_SECONDS,
    CAPTCHA_VERIFY_MAX_ATTEMPTS,
    CAPTCHA_TOLERANCE_PX,
    CAPTCHA_IMAGE_WIDTH,
    CAPTCHA_IMAGE_HEIGHT,
    SLIDE_TOLERANCE_PX,
)
from utils.captcha_image import generate_click_captcha, validate_click_points
from utils.slide_captcha_image import (
    generate_slide_captcha,
    validate_slide_offset,
    validate_slide_track,
)
from utils.ticket_util import (
    generate_ticket,
    hash_ticket,
    build_ticket_data,
    store_ticket,
    read_and_check_challenge_attempts,
    delete_challenge,
)
from utils.rate_limiter import hash_ip
from utils.log_util import logger
from utils.audit_util import audit_log


class CaptchaService:
    """
    顺序点击验证码服务层
    """

    @classmethod
    async def create_click_challenge_service(
        cls,
        redis: aioredis.Redis,
        char_count: Optional[int] = None,
        use_chinese: bool = True,
    ) -> dict:
        """
        签发点击验证码挑战。

        1. 使用 CSPRNG 生成至少 128 bit 的 challenge_id
        2. 随机生成图片、字符、位置、旋转和干扰元素
        3. 正确答案只存 Redis，key: captcha:challenge:{challenge_id}，TTL 120s
        4. 响应中不得返回正确坐标或可推导答案的字段

        Args:
            redis: Redis 连接
            char_count: 字符数量（None 则随机 3-5）
            use_chinese: 是否使用中文字符

        Returns:
            {
                'challenge_id': str,
                'img': str (base64),
                'prompt': [str, ...],
                'expires_in': 120,
            }
        """
        # 生成挑战 ID（至少 128 bit）
        challenge_id = secrets.token_hex(16)  # 128 bit = 16 bytes = 32 hex chars

        # 生成图片和正确答案
        base64_img, prompt_list, correct_points = generate_click_captcha(
            char_count=char_count,
            use_chinese=use_chinese,
        )

        # 构建挑战数据（只存 Redis，不返回给前端）
        challenge_data = {
            'challenge_id': challenge_id,
            'prompt': prompt_list,
            'correct_points': correct_points,  # 包含坐标、顺序、字符
            'char_count': len(prompt_list),
            'created_at': int(time.time()),
            'attempts': 0,
            'image_width': CAPTCHA_IMAGE_WIDTH,
            'image_height': CAPTCHA_IMAGE_HEIGHT,
        }

        # 存入 Redis（原子操作）
        key = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{challenge_id}'
        await redis.set(key, json.dumps(challenge_data), ex=CHALLENGE_TTL_SECONDS)

        logger.info(f'captcha challenge created: id={challenge_id} chars={prompt_list}')

        return {
            'challenge_id': challenge_id,
            'img': base64_img,
            'prompt': prompt_list,
            'expires_in': CHALLENGE_TTL_SECONDS,
        }

    @classmethod
    async def verify_click_challenge_service(
        cls,
        redis: aioredis.Redis,
        challenge_id: str,
        points: list,
        client_ip: str = 'unknown',
        center: Optional[str] = None,
    ) -> dict:
        """
        核验点击挑战。

        使用 Redis Lua 脚本原子操作：
        1. 读取挑战数据
        2. 严格校验点数量、order、数值范围和请求体大小
        3. 坐标容差按原图像素换算（25px），不由前端传入
        4. 每次失败原子递增尝试次数；达到 3 次立即删除挑战
        5. 成功后删除挑战答案，生成至少 256 bit 的不可预测 captcha_ticket
        6. Redis 仅保存 ticket 的哈希，TTL 120 秒
        7. ticket 绑定用途 login、center 和风险上下文

        Args:
            redis: Redis 连接
            challenge_id: 挑战 ID
            points: 提交的点击坐标 [{'x': 0.23, 'y': 0.61, 'order': 1}, ...]
            client_ip: 客户端 IP
            center: X-Dash-Center 头值

        Returns:
            {
                'captcha_ticket': str,
                'expires_in': 120,
            }

        Raises:
            CaptchaException: 验证失败（统一错误消息，不泄露哪个点错误）
        """
        from exceptions.exception import CaptchaException

        # 1. 严格校验输入
        if not points or not isinstance(points, list):
            raise CaptchaException(message='验证失败，请重试')

        if len(points) < 1 or len(points) > 10:
            raise CaptchaException(message='验证失败，请重试')

        # 校验每个点的数据范围
        for pt in points:
            if not isinstance(pt, dict):
                raise CaptchaException(message='验证失败，请重试')
            x = pt.get('x')
            y = pt.get('y')
            order = pt.get('order')
            if x is None or y is None or order is None:
                raise CaptchaException(message='验证失败，请重试')
            if not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
                raise CaptchaException(message='验证失败，请重试')
            if x < 0 or x > 1 or y < 0 or y > 1:
                raise CaptchaException(message='验证失败，请重试')
            if not isinstance(order, (int, float)) or order < 1:
                raise CaptchaException(message='验证失败，请重试')

        # 2. 校验 order 从 1 开始连续不重复
        orders = sorted([int(p['order']) for p in points])
        expected_orders = list(range(1, len(points) + 1))
        if orders != expected_orders:
            raise CaptchaException(message='验证失败，请重试')

        # 3. 原子读取挑战并递增尝试次数
        challenge_data = await read_and_check_challenge_attempts(
            redis,
            challenge_id,
            max_attempts=CAPTCHA_VERIFY_MAX_ATTEMPTS,
            ttl=CHALLENGE_TTL_SECONDS,
        )

        if challenge_data is None:
            # 挑战不存在或已过期
            raise CaptchaException(message='验证失败，请重试')

        # 检查是否已被消费（达到最大尝试次数）
        if challenge_data.get('consumed'):
            logger.warning(f'captcha challenge consumed due to max attempts: id={challenge_id}')
            audit_log(
                event_type='CAPTCHA_BLOCK',
                ip=client_ip,
                detail={'challenge_id': challenge_id, 'reason': 'max_attempts'},
                success=False,
            )
            raise CaptchaException(message='验证失败，请重试')

        # 4. 校验点数量是否匹配
        correct_points = challenge_data.get('correct_points', [])
        current_attempts = challenge_data.get('attempts', 0)

        if len(points) != len(correct_points):
            if current_attempts >= CAPTCHA_VERIFY_MAX_ATTEMPTS:
                await delete_challenge(redis, challenge_id)
                audit_log(
                    event_type='CAPTCHA_BLOCK',
                    ip=client_ip,
                    detail={'challenge_id': challenge_id, 'reason': 'max_attempts'},
                    success=False,
                )
            else:
                audit_log(
                    event_type='CAPTCHA_FAILURE',
                    ip=client_ip,
                    detail={'challenge_id': challenge_id, 'attempt': current_attempts},
                    success=False,
                )
            raise CaptchaException(message='验证失败，请重试')

        # 5. 坐标校验（容差按原图像素换算）
        is_valid = validate_click_points(
            correct_points=correct_points,
            submitted_points=points,
            tolerance_px=CAPTCHA_TOLERANCE_PX,
            image_width=challenge_data.get('image_width', CAPTCHA_IMAGE_WIDTH),
            image_height=challenge_data.get('image_height', CAPTCHA_IMAGE_HEIGHT),
        )

        if not is_valid:
            if current_attempts >= CAPTCHA_VERIFY_MAX_ATTEMPTS:
                await delete_challenge(redis, challenge_id)
                audit_log(
                    event_type='CAPTCHA_BLOCK',
                    ip=client_ip,
                    detail={'challenge_id': challenge_id, 'reason': 'max_attempts'},
                    success=False,
                )
            else:
                audit_log(
                    event_type='CAPTCHA_FAILURE',
                    ip=client_ip,
                    detail={'challenge_id': challenge_id, 'attempt': current_attempts},
                    success=False,
                )
            # 统一错误消息，不泄露哪个点错
            raise CaptchaException(message='验证失败，请重试')

        # 6. 验证成功：删除挑战，生成 ticket
        await delete_challenge(redis, challenge_id)

        # 生成至少 256 bit 的不可预测 ticket
        ticket = generate_ticket(bits=256)
        ticket_hash = hash_ticket(ticket)

        # 构建 ticket 数据（绑定用途和上下文）
        ip_hash = hash_ip(client_ip)
        ticket_data = build_ticket_data(
            ticket_hash=ticket_hash,
            purpose='login',
            center=center or '',
            client_ip_hash=ip_hash,
            risk_context={
                'challenge_id': challenge_id,
                'verified_at': int(time.time()),
            },
        )

        # 只存哈希到 Redis
        await store_ticket(redis, ticket_hash, ticket_data, ttl=TICKET_TTL_SECONDS)

        logger.info(f'captcha verified successfully: challenge_id={challenge_id}')

        audit_log(
            event_type='CAPTCHA_SUCCESS',
            ip=client_ip,
            detail={'challenge_id': challenge_id},
            success=True,
        )

        return {
            'captcha_ticket': ticket,
            'expires_in': TICKET_TTL_SECONDS,
        }

    # ── 滑动拼图验证码（与点击验证码共用票据体系） ──

    @classmethod
    async def create_slide_challenge_service(
        cls,
        redis: aioredis.Redis,
    ) -> dict:
        """
        签发滑动拼图验证码挑战。

        1. 服务端程序化生成背景图与拼图块，随机确定缺口位置
        2. 缺口坐标只写 Redis，绝不下发给前端
        3. 返回背景图、拼图块、拼图块纵向位置与相对宽度

        Returns:
            {
                'challenge_id': str,
                'img': str (base64 背景图),
                'slider': str (base64 拼图块),
                'slider_y': float (缺口上边界，归一化),
                'slider_ratio': float (拼图块边长 / 图片宽度),
                'expires_in': int,
            }
        """
        challenge_id = secrets.token_hex(16)

        (
            background_b64,
            piece_b64,
            target_x,
            target_y,
            piece_ratio,
        ) = generate_slide_captcha()

        challenge_data = {
            'type': 'slide_puzzle',
            'challenge_id': challenge_id,
            'target_x': target_x,
            'target_y': target_y,
            'piece_ratio': piece_ratio,
            'image_width': CAPTCHA_IMAGE_WIDTH,
            'image_height': CAPTCHA_IMAGE_HEIGHT,
            'created_at': int(time.time()),
            'attempts': 0,
        }

        key = f'{RedisInitKeyConfig.CAPTCHA_CHALLENGE.key}:{challenge_id}'
        await redis.set(key, json.dumps(challenge_data), ex=CHALLENGE_TTL_SECONDS)

        logger.info(f'slide captcha challenge created: id={challenge_id}')

        return {
            'challenge_id': challenge_id,
            'img': background_b64,
            'slider': piece_b64,
            'slider_y': target_y,
            'slider_ratio': piece_ratio,
            'expires_in': CHALLENGE_TTL_SECONDS,
        }

    @classmethod
    async def verify_slide_challenge_service(
        cls,
        redis: aioredis.Redis,
        challenge_id: str,
        offset: float,
        track: Optional[list] = None,
        client_ip: str = 'unknown',
        center: Optional[str] = None,
    ) -> dict:
        """
        核验滑动拼图挑战。

        校验层次：
        1. Redis 中挑战存在且未过期、未被消费（失败次数未超限）
        2. 水平偏移量与缺口位置误差在容差内（容差由服务端换算，前端不可传入）
        3. 拖动轨迹具备真人特征（时长、采样点、方向抖动）

        失败统一返回「验证失败，请重试」，不泄露具体是位置错还是轨迹错。
        """
        from exceptions.exception import CaptchaException

        if not isinstance(offset, (int, float)) or offset < 0 or offset > 1:
            raise CaptchaException(message='验证失败，请重试')

        challenge_data = await read_and_check_challenge_attempts(
            redis,
            challenge_id,
            max_attempts=CAPTCHA_VERIFY_MAX_ATTEMPTS,
            ttl=CHALLENGE_TTL_SECONDS,
        )

        if challenge_data is None:
            raise CaptchaException(message='验证失败，请重试')

        if challenge_data.get('consumed'):
            logger.warning(f'slide challenge consumed due to max attempts: id={challenge_id}')
            audit_log(
                event_type='CAPTCHA_BLOCK',
                ip=client_ip,
                detail={'challenge_id': challenge_id, 'reason': 'max_attempts'},
                success=False,
            )
            raise CaptchaException(message='验证失败，请重试')

        if challenge_data.get('type') != 'slide_puzzle':
            # 挑战类型与校验接口不匹配（可能是把点击挑战提交到滑块接口）
            await delete_challenge(redis, challenge_id)
            raise CaptchaException(message='验证失败，请重试')

        current_attempts = challenge_data.get('attempts', 0)

        track_ok, track_reason = validate_slide_track(track or [])
        position_ok = validate_slide_offset(
            target_x=challenge_data.get('target_x', 0.0),
            submitted_x=float(offset),
            tolerance_px=SLIDE_TOLERANCE_PX,
            image_width=challenge_data.get('image_width', CAPTCHA_IMAGE_WIDTH),
        )

        if not (track_ok and position_ok):
            if current_attempts >= CAPTCHA_VERIFY_MAX_ATTEMPTS:
                await delete_challenge(redis, challenge_id)
                audit_log(
                    event_type='CAPTCHA_BLOCK',
                    ip=client_ip,
                    detail={'challenge_id': challenge_id, 'reason': 'max_attempts'},
                    success=False,
                )
            else:
                audit_log(
                    event_type='CAPTCHA_FAILURE',
                    ip=client_ip,
                    detail={
                        'challenge_id': challenge_id,
                        'attempt': current_attempts,
                        'position_ok': position_ok,
                        'track_reason': track_reason,
                    },
                    success=False,
                )
            raise CaptchaException(message='验证失败，请重试')

        # 验证成功：一次性销毁挑战并签发票据
        await delete_challenge(redis, challenge_id)

        ticket = generate_ticket(bits=256)
        ticket_hash = hash_ticket(ticket)
        ip_hash = hash_ip(client_ip)
        ticket_data = build_ticket_data(
            ticket_hash=ticket_hash,
            purpose='login',
            center=center or '',
            client_ip_hash=ip_hash,
            risk_context={
                'challenge_id': challenge_id,
                'captcha_type': 'slide_puzzle',
                'verified_at': int(time.time()),
            },
        )
        await store_ticket(redis, ticket_hash, ticket_data, ttl=TICKET_TTL_SECONDS)

        logger.info(f'slide captcha verified successfully: challenge_id={challenge_id}')
        audit_log(
            event_type='CAPTCHA_SUCCESS',
            ip=client_ip,
            detail={'challenge_id': challenge_id, 'captcha_type': 'slide_puzzle'},
            success=True,
        )

        return {
            'captcha_ticket': ticket,
            'expires_in': TICKET_TTL_SECONDS,
        }

    # ── 兼容旧版数学验证码（保留给未迁移的前端页面） ──

    @classmethod
    async def create_captcha_image_service(cls):
        """
        兼容旧版数学验证码。

        当 captcha_type 为 'math' 时使用。
        """
        import base64
        import io
        import os
        import random
        from PIL import Image, ImageDraw, ImageFont

        image = Image.new('RGB', (160, 60), color='#EAEAEA')
        draw = ImageDraw.Draw(image)

        font_path = os.path.join(os.path.abspath(os.getcwd()), 'assets', 'font', 'Arial.ttf')
        font = ImageFont.truetype(font_path, size=30) if os.path.isfile(font_path) else ImageFont.load_default()

        num1 = random.randint(0, 9)
        num2 = random.randint(0, 9)
        operational_character_list = ['+', '-', '*']
        operational_character = random.choice(operational_character_list)
        if operational_character == '+':
            result = num1 + num2
        elif operational_character == '-':
            result = num1 - num2
        else:
            result = num1 * num2

        text = f'{num1} {operational_character} {num2} = ?'
        draw.text((25, 15), text, fill='blue', font=font)

        buffer = io.BytesIO()
        image.save(buffer, format='PNG')
        base64_string = base64.b64encode(buffer.getvalue()).decode()

        return [base64_string, result]
