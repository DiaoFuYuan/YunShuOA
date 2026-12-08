"""
顺序点击验证码图片生成器

服务端随机生成包含中文/数字字符的图片，每个字符随机位置、旋转、颜色。
添加干扰曲线和噪点。返回 base64 PNG 和正确答案坐标。

所有可信判断在服务端完成，前端只展示挑战和采集坐标。

字体策略（__init__ 时强制校验，失败则拒绝启动）：
1. CAPTCHA_FONT_PATH 环境变量（最高优先级）
2. 项目内置 assets/fonts/NotoSansSC-Regular.otf
3. 操作系统常见中文字体路径兜底（Windows / Linux / macOS）
4. 所有路径均不可用 → raise RuntimeError，不允许静默降级
"""
import base64
import io
import math
import os
import random
import secrets
import sys
from typing import List, Tuple

from PIL import Image, ImageDraw, ImageFont, ImageFilter

from config.security_config import (
    CAPTCHA_IMAGE_WIDTH,
    CAPTCHA_IMAGE_HEIGHT,
    CAPTCHA_CHAR_COUNT_MIN,
    CAPTCHA_CHAR_COUNT_MAX,
    CAPTCHA_ROTATION_MIN,
    CAPTCHA_ROTATION_MAX,
)

# ── 字符池 ──
# 常用中文汉字（笔画清晰、易辨识）
_CHINESE_CHAR_POOL: List[str] = list(
    "云枢澜峰岳川渊泽霖霜霞霆露霭霄穹苍茫浩瀚渺寥"
    "松柏杨柳梅兰竹菊荷桂枫桦榕樟楠檀"
    "金银铜铁玉石珠璧瑾瑜玲珑璀璨"
    "龙虎凤麒麟鹤鹏鲲鹰燕鸿鹄鸾"
    "春夏秋冬晨暮旦夕昼夜朝晖晚照"
    "剑盾弓弩刀刃枪戟旗帜船舫桥梁"
    "书信笔墨砚纸锦帛丝绸绣绮罗"
    "山水田林湖海江河溪涧潭瀑泉"
)

# 备用字母数字池
_ALPHANUM_POOL: List[str] = list("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")

# ── 字体路径候选列表（按优先级排列）──
_PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

_CJK_FONT_CANDIDATES: List[str] = [
    # 0. 环境变量覆盖（运行时解析）
    # 1. 项目内置字体
    os.path.join(_PROJECT_ROOT, 'assets', 'fonts', 'NotoSansSC-Regular.otf'),
    os.path.join(_PROJECT_ROOT, 'assets', 'fonts', 'NotoSansSC-Regular.ttf'),
    os.path.join(_PROJECT_ROOT, 'assets', 'fonts', 'NotoSansCJKsc-Regular.otf'),
    # 2. Linux 常见中文字体
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
    '/usr/share/fonts/truetype/arphic/uming.ttc',
    '/usr/share/fonts/truetype/arphic/ukai.ttc',
    # 3. macOS 常见中文字体
    '/System/Library/Fonts/PingFang.ttc',
    '/System/Library/Fonts/STHeiti Light.ttc',
    '/System/Library/Fonts/STHeiti Medium.ttc',
    '/Library/Fonts/Arial Unicode.ttf',
    # 4. Windows 常见中文字体
    'C:/Windows/Fonts/simhei.ttf',
    'C:/Windows/Fonts/simsun.ttc',
    'C:/Windows/Fonts/msyh.ttc',
    'C:/Windows/Fonts/msyhbd.ttc',
]


def _resolve_captcha_font_path() -> str:
    """
    解析验证码中文字体路径。

    优先级：
    1. 环境变量 CAPTCHA_FONT_PATH
    2. 项目内置 assets/fonts/NotoSansSC-Regular.otf
    3. 操作系统常见中文字体路径
    """
    env_path = os.getenv('CAPTCHA_FONT_PATH', '').strip()
    if env_path:
        if os.path.isfile(env_path):
            return env_path
        raise RuntimeError(
            f'CAPTCHA_FONT_PATH 指定的字体文件不存在: {env_path}'
        )

    for path in _CJK_FONT_CANDIDATES:
        if os.path.isfile(path):
            return path

    searched = [env_path] + _CJK_FONT_CANDIDATES if env_path else _CJK_FONT_CANDIDATES
    raise RuntimeError(
        '无法找到可用于验证码生成的中文字体。\n'
        '已搜索以下路径:\n  ' + '\n  '.join(searched) + '\n'
        '解决方法:\n'
        '  1. 将 NotoSansSC-Regular.otf 放入项目 assets/fonts/ 目录\n'
        '  2. 或设置环境变量 CAPTCHA_FONT_PATH=/path/to/chinese-font.otf\n'
        '  3. 或安装系统中文字体包 (apt install fonts-wqy-zenhei / yum install wqy-zenhei-fonts)'
    )


# ── 模块加载时强制校验字体 ──
# 避免运行时静默生成没有中文目标字的验证码图片
_CAPTCHA_FONT_PATH: str = _resolve_captcha_font_path()


def _get_font(size: int) -> ImageFont.FreeTypeFont:
    """获取验证码中文字体（模块加载时已校验可用性）"""
    return ImageFont.truetype(_CAPTCHA_FONT_PATH, size=size)


def _random_color(min_brightness: int = 40, max_brightness: int = 180) -> Tuple[int, int, int]:
    """生成随机颜色（确保可读性）"""
    return (
        secrets.randbelow(max_brightness - min_brightness) + min_brightness,
        secrets.randbelow(max_brightness - min_brightness) + min_brightness,
        secrets.randbelow(max_brightness - min_brightness) + min_brightness,
    )


def _random_position(
    char_count: int,
    width: int,
    height: int,
    margin: int = 50,
    min_distance: int = 60,
) -> List[Tuple[int, int]]:
    """
    为字符随机分配不重叠的位置。

    Returns:
        像素坐标列表 [(cx, cy), ...]
    """
    positions: List[Tuple[int, int]] = []
    max_attempts = 100
    for _ in range(char_count):
        for _ in range(max_attempts):
            cx = secrets.randbelow(width - 2 * margin) + margin
            cy = secrets.randbelow(height - 2 * margin) + margin
            # 检查与已有位置的距离
            if all(
                math.hypot(cx - px, cy - py) >= min_distance for px, py in positions
            ):
                positions.append((cx, cy))
                break
        else:
            # 如果找不到不重叠的位置，强制放置
            cx = secrets.randbelow(width - 2 * margin) + margin
            cy = secrets.randbelow(height - 2 * margin) + margin
            positions.append((cx, cy))
    return positions


def _draw_interference_lines(draw: ImageDraw.ImageDraw, width: int, height: int):
    """绘制干扰曲线"""
    num_lines = secrets.randbelow(4) + 2  # 2-5 条曲线
    for _ in range(num_lines):
        color = _random_color(80, 200)
        points = []
        start_x = secrets.randbelow(width)
        start_y = secrets.randbelow(height)
        for _ in range(secrets.randbelow(4) + 2):  # 2-5 个控制点
            points.append((
                (start_x + secrets.randbelow(width // 3)) % width,
                (start_y + secrets.randbelow(height // 3)) % height,
            ))
        # 使用贝塞尔曲线近似
        if len(points) >= 2:
            draw.line(points, fill=color, width=secrets.randbelow(2) + 1)


def _draw_noise(image: Image.Image, intensity: float = 0.02):
    """添加随机噪点"""
    pixels = image.load()
    width, height = image.size
    for _ in range(int(width * height * intensity)):
        x = secrets.randbelow(width)
        y = secrets.randbelow(height)
        noise = secrets.randbelow(256)
        pixels[x, y] = (noise, noise, noise)


def _draw_interference_chars(
    draw: ImageDraw.ImageDraw,
    font: ImageFont.FreeTypeFont,
    width: int,
    height: int,
    count: int = 3,
):
    """绘制干扰字符（半透明小字）"""
    for _ in range(count):
        char = secrets.choice(_ALPHANUM_POOL)
        x = secrets.randbelow(width - 30) + 10
        y = secrets.randbelow(height - 30) + 10
        color = _random_color(150, 230)
        small_font = _get_font(secrets.randbelow(12) + 14)
        draw.text((x, y), char, fill=color, font=small_font)


def _rotate_char_image(
    char: str,
    font: ImageFont.FreeTypeFont,
    color: Tuple[int, int, int],
    angle: float,
) -> Image.Image:
    """创建旋转后的单个字符图像（透明背景）"""
    # 获取字符边界框
    temp_img = Image.new('RGBA', (200, 200), (0, 0, 0, 0))
    temp_draw = ImageDraw.Draw(temp_img)
    temp_draw.text((10, 10), char, fill=color + (255,), font=font)
    bbox = temp_img.getbbox()
    if bbox is None:
        # 回退
        char_img = Image.new('RGBA', (80, 80), (0, 0, 0, 0))
        char_draw = ImageDraw.Draw(char_img)
        char_draw.text((5, 5), char, fill=color + (255,), font=font)
    else:
        # 裁剪到字符实际大小
        padding = 10
        char_img = temp_img.crop((
            max(0, bbox[0] - padding),
            max(0, bbox[1] - padding),
            min(200, bbox[2] + padding),
            min(200, bbox[3] + padding),
        ))
    # 旋转
    return char_img.rotate(angle, expand=True, resample=Image.BICUBIC)


def generate_click_captcha(
    char_count: int = None,
    use_chinese: bool = True,
) -> Tuple[str, List[str], List[dict]]:
    """
    生成顺序点击验证码图片。

    Args:
        char_count: 字符数量（None 则随机 3-5）
        use_chinese: 是否使用中文（False 则使用字母数字）

    Returns:
        (base64_png, prompt_list, correct_points)
        - base64_png: 不含 data URL 前缀的 base64 编码 PNG
        - prompt_list: 提示字符列表，如 ['云', '枢', '澜']
        - correct_points: 正确答案列表 [{'x': 0.23, 'y': 0.61, 'order': 1, 'char': '云'}, ...]
    """
    width = CAPTCHA_IMAGE_WIDTH
    height = CAPTCHA_IMAGE_HEIGHT

    if char_count is None:
        char_count = secrets.randbelow(CAPTCHA_CHAR_COUNT_MAX - CAPTCHA_CHAR_COUNT_MIN + 1) + CAPTCHA_CHAR_COUNT_MIN

    # 选择字符（不重复）
    pool = _CHINESE_CHAR_POOL if use_chinese else _ALPHANUM_POOL
    if char_count > len(pool):
        char_count = len(pool)
    chars = random.sample(pool, char_count)
    # 打乱顺序就是答案顺序
    random.shuffle(chars)

    # 分配位置
    font_size = secrets.randbelow(12) + 32  # 32-43
    font = _get_font(font_size)
    positions = _random_position(char_count, width, height)

    # 创建图像
    bg_color = _random_color(200, 255)  # 浅色背景
    image = Image.new('RGB', (width, height), bg_color)
    draw = ImageDraw.Draw(image)

    # 背景纹理
    for _ in range(secrets.randbelow(5) + 3):
        color = _random_color(200, 245)
        rx = secrets.randbelow(width)
        ry = secrets.randbelow(height)
        rw = secrets.randbelow(60) + 20
        rh = secrets.randbelow(30) + 10
        draw.ellipse([rx, ry, rx + rw, ry + rh], fill=color)

    # 绘制干扰曲线
    _draw_interference_lines(draw, width, height)

    # 绘制干扰字符
    _draw_interference_chars(draw, font, width, height, count=char_count + 2)

    # 绘制目标字符（旋转后粘贴）
    correct_points: List[dict] = []
    for i, (char, (cx, cy)) in enumerate(zip(chars, positions)):
        angle = secrets.randbelow(CAPTCHA_ROTATION_MAX - CAPTCHA_ROTATION_MIN + 1) + CAPTCHA_ROTATION_MIN
        color = _random_color(10, 100)  # 深色文字
        char_img = _rotate_char_image(char, font, color, float(angle))
        # 粘贴到主图像（以 cx, cy 为中心）
        paste_x = cx - char_img.width // 2
        paste_y = cy - char_img.height // 2
        # 处理 RGBA 透明通道
        image.paste(char_img, (paste_x, paste_y), char_img if char_img.mode == 'RGBA' else None)

        # 记录归一化坐标 [0, 1]
        correct_points.append({
            'x': round(cx / width, 4),
            'y': round(cy / height, 4),
            'order': i + 1,
            'char': char,
        })

    # 添加噪点
    _draw_noise(image, intensity=0.015)

    # 轻微模糊（让 OCR 更难，但不影响人眼识别）
    image = image.filter(ImageFilter.GaussianBlur(radius=0.3))

    # 转换为 base64
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    base64_string = base64.b64encode(buffer.getvalue()).decode('ascii')

    # prompt 是字符列表（按答案顺序）
    prompt_list = chars.copy()

    return base64_string, prompt_list, correct_points


def validate_click_points(
    correct_points: List[dict],
    submitted_points: List[dict],
    tolerance_px: int = 25,
    image_width: int = CAPTCHA_IMAGE_WIDTH,
    image_height: int = CAPTCHA_IMAGE_HEIGHT,
) -> bool:
    """
    校验提交的点击坐标是否与正确答案匹配。

    坐标容差按原图像素换算，不由前端传入。

    Args:
        correct_points: 正确答案 [{'x': 0.23, 'y': 0.61, 'order': 1}, ...]
        submitted_points: 提交坐标 [{'x': 0.23, 'y': 0.61, 'order': 1}, ...]
        tolerance_px: 像素容差
        image_width: 图片宽度
        image_height: 图片高度

    Returns:
        是否验证通过
    """
    if len(submitted_points) != len(correct_points):
        return False

    tolerance_x = tolerance_px / image_width
    tolerance_y = tolerance_px / image_height

    # 按 order 排序
    correct_sorted = sorted(correct_points, key=lambda p: p['order'])
    submitted_sorted = sorted(submitted_points, key=lambda p: p['order'])

    for cp, sp in zip(correct_sorted, submitted_sorted):
        dx = abs(cp['x'] - sp['x'])
        dy = abs(cp['y'] - sp['y'])
        if dx > tolerance_x or dy > tolerance_y:
            return False

    return True
