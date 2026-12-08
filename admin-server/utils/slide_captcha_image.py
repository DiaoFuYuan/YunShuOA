"""
滑动拼图验证码图片生成与校验

设计要点：
- 背景图由服务端程序化生成（渐变 + 光斑 + 曲线 + 噪点），不依赖外部素材，
  避免版权与素材管理问题，同时保证每次题目不可预测。
- 在随机位置用拼图形状蒙版抠出缺口：缺口区域压暗并描白边，拼图块带透明通道。
- 缺口横坐标只保存在 Redis，不下发给前端；前端只能拿到「图 + 拼图块 + 纵向位置」。
- 校验同时检查水平对齐误差和拖动轨迹的真人特征。

所有可信判断在服务端完成，前端只负责交互与轨迹采集。
"""
import base64
import colorsys
import io
import math
import secrets
import logging
import os
from functools import lru_cache
from typing import List, Optional, Tuple

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageOps

from config.security_config import (
    CAPTCHA_IMAGE_HEIGHT,
    CAPTCHA_IMAGE_WIDTH,
    SLIDE_PIECE_SIZE,
    SLIDE_TOLERANCE_PX,
    SLIDE_TRACK_MAX_DURATION_MS,
    SLIDE_TRACK_MIN_DURATION_MS,
    SLIDE_TRACK_MIN_POINTS,
)

logger = logging.getLogger(__name__)

_BACKEND_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _hsv(hue: float, sat: float, val: float) -> Tuple[int, int, int]:
    r, g, b = colorsys.hsv_to_rgb((hue % 360) / 360.0, sat, val)
    return int(r * 255), int(g * 255), int(b * 255)


# =============================================================================
# 图库背景（优先）＋ 程序化背景（兜底）
# =============================================================================

# 图库目录优先级：环境变量 > 前端 static/captcha-bg > backend/resource/captcha_bg
LIBRARY_DIR_ENV = 'CAPTCHA_BG_DIR'
_LIBRARY_SUFFIXES = ('.jpg', '.jpeg', '.png', '.webp', '.bmp')
_library_index = {'stamp': None, 'files': []}

# 默认图库：与前端同仓库，放在 dash-fastapi-frontend-sc/static/captcha-bg/
_FRONTEND_LIBRARY_DIR = os.path.normpath(
    os.path.join(
        _BACKEND_ROOT, '..', 'dash-fastapi-frontend-sc', 'static', 'captcha-bg'
    )
)
_LEGACY_LIBRARY_DIR = os.path.join(_BACKEND_ROOT, 'resource', 'captcha_bg')


def library_dir() -> str:
    """
    返回图库目录。

    优先级：CAPTCHA_BG_DIR 环境变量 > 前端 static/captcha-bg > 后端 resource/captcha_bg。
    前端目录不存在时自动回退，避免部署结构差异导致验证码不可用。
    """
    override = (os.getenv(LIBRARY_DIR_ENV) or '').strip()
    if override:
        return override
    if os.path.isdir(_FRONTEND_LIBRARY_DIR):
        return _FRONTEND_LIBRARY_DIR
    return _LEGACY_LIBRARY_DIR


def _list_library_images() -> List[str]:
    """
    列出图库目录下的可用图片。

    以目录 mtime 做缓存键：新增/删除文件会刷新；仅替换文件内容时
    目录 mtime 不变，需重启服务或 touch 目录后生效。
    """
    directory = library_dir()
    try:
        stamp = os.path.getmtime(directory)
    except OSError:
        return []

    if _library_index['stamp'] == stamp:
        return _library_index['files']

    files: List[str] = []
    try:
        for name in sorted(os.listdir(directory)):
            if not name.lower().endswith(_LIBRARY_SUFFIXES):
                continue
            path = os.path.join(directory, name)
            if os.path.isfile(path):
                files.append(path)
    except OSError:
        files = []

    _library_index['stamp'] = stamp
    _library_index['files'] = files
    return files


@lru_cache(maxsize=32)
def _decode_source_image(path: str, mtime: float) -> Image.Image:
    """
    解码图库图片（按 路径+mtime 缓存，避免每次验证都读盘解码）。

    返回的 Image 只被 crop/resize/transpose 使用，这些都返回新对象，
    因此缓存实例不会被就地修改。
    """
    with Image.open(path) as source:
        source.load()
        # 手机竖拍照片依赖 EXIF Orientation，必须先纠正再裁切
        upright = ImageOps.exif_transpose(source) or source
        return upright.convert('RGB')


def _crop_to_cover(image: Image.Image, width: int, height: int) -> Image.Image:
    """
    等比覆盖后随机裁剪到目标尺寸。

    先按 cover 缩放并额外随机放大 0~30%，再做随机偏移裁剪，
    使同一张素材每次生成的位置/取景都不同。
    """
    source_w, source_h = image.size
    if source_w <= 0 or source_h <= 0:
        raise ValueError('图库图片尺寸无效')

    zoom = 1.0 + secrets.randbelow(31) / 100.0
    scale = max(width / source_w, height / source_h) * zoom
    target_w = max(width, int(round(source_w * scale)))
    target_h = max(height, int(round(source_h * scale)))

    resized = image.resize((target_w, target_h), Image.LANCZOS)
    max_left = target_w - width
    max_top = target_h - height
    left = secrets.randbelow(max_left + 1) if max_left > 0 else 0
    top = secrets.randbelow(max_top + 1) if max_top > 0 else 0

    cropped = resized.crop((left, top, left + width, top + height))
    # 随机水平镜像，降低以固定图片做指纹匹配的可能
    if secrets.randbelow(2):
        cropped = cropped.transpose(Image.FLIP_LEFT_RIGHT)
    return cropped


def _library_background(width: int, height: int) -> Optional[Image.Image]:
    """从图库随机取一张图并裁剪；图库为空或全部解码失败时返回 None。"""
    files = _list_library_images()
    if not files:
        return None

    attempts = min(len(files), 4)
    pool = list(files)
    picked: List[str] = []
    for _ in range(attempts):
        picked.append(pool.pop(secrets.randbelow(len(pool))))
    for path in picked:
        try:
            image = _decode_source_image(path, os.path.getmtime(path))
            return _crop_to_cover(image, width, height)
        except Exception as exc:  # 单张损坏不应影响验证码可用性
            logger.warning('captcha background skipped: %s (%s)', path, exc)
    return None


def _make_background(width: int, height: int) -> Image.Image:
    """
    生成验证码背景图：优先使用本地图库，图库为空时回退程序化生成。

    放图到 resource/captcha_bg/（或 CAPTCHA_BG_DIR 指定目录）即可生效，
    无需改代码；建议使用已获授权的素材（CC0 图库或自有图片）。
    """
    library = _library_background(width, height)
    if library is not None:
        return library
    return _procedural_background(width, height)


def _ridge_points(
    width: int,
    base_y: float,
    amplitude: float,
    peaks: int,
) -> List[Tuple[int, int]]:
    """生成一条由随机峰顶连成的山脊线（比纯正弦更像真实山形）。"""
    step = max(4, width // (peaks * 3))
    anchors: List[Tuple[float, int]] = [(0, int(base_y))]
    for index in range(1, peaks):
        x = width * index / peaks
        y = base_y - amplitude * (0.45 + secrets.randbelow(70) / 100.0)
        anchors.append((x, int(y)))
    anchors.append((width, int(base_y)))

    points: List[Tuple[int, int]] = []
    for (x0, y0), (x1, y1) in zip(anchors, anchors[1:]):
        span = max(1, int(x1 - x0))
        for offset in range(0, span, step):
            t = offset / span
            # 余弦插值：峰顶圆润、山腰内凹
            eased = (1 - math.cos(t * math.pi)) / 2
            points.append((int(x0) + offset, int(y0 + (y1 - y0) * eased)))
    points.append((width, int(anchors[-1][1])))
    return points


def _procedural_background(width: int, height: int) -> Image.Image:
    """
    程序化生成自然风景背景（天空渐变 + 光源 + 层叠山脊 + 雾气 + 暗角 + 颗粒）。

    不使用任何外部素材，因此每张图都不同，也无法被离线比图定位。
    """
    base_hue = secrets.randbelow(360)
    is_warm = secrets.randbelow(2) == 0

    # 1. 天空纵向渐变
    top_color = _hsv(base_hue, 0.42, 0.72)
    horizon_hue = base_hue + (24 if is_warm else -24)
    horizon_color = _hsv(horizon_hue, 0.26, 0.94)
    sky = Image.new('RGB', (1, height))
    for y in range(height):
        t = y / max(1, height - 1)
        sky.putpixel(
            (0, y),
            tuple(
                int(top_color[i] + (horizon_color[i] - top_color[i]) * (t ** 0.75))
                for i in range(3)
            ),
        )
    image = sky.resize((width, height), Image.BILINEAR).convert('RGBA')

    # 2. 光源与光晕
    glow = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    gx = secrets.randbelow(width)
    gy = int(height * (0.10 + secrets.randbelow(30) / 100.0))
    for radius, alpha in ((130, 46), (86, 70), (48, 110)):
        glow_draw.ellipse(
            [gx - radius, gy - radius, gx + radius, gy + radius],
            fill=_hsv(horizon_hue + 30, 0.12, 1.0) + (alpha,),
        )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=22))
    image = Image.alpha_composite(image, glow)

    # 2.5 云带：只在天空区域，柔和的水平雾团
    cloud = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    cloud_draw = ImageDraw.Draw(cloud)
    for _ in range(secrets.randbelow(3) + 3):
        cy = int(height * (0.06 + secrets.randbelow(38) / 100.0))
        cx = secrets.randbelow(width)
        cw = int(width * (0.18 + secrets.randbelow(30) / 100.0))
        ch = int(height * (0.05 + secrets.randbelow(7) / 100.0))
        cloud_draw.ellipse(
            [cx - cw, cy - ch, cx + cw, cy + ch],
            fill=(255, 255, 255, 26 + secrets.randbelow(24)),
        )
    cloud = cloud.filter(ImageFilter.GaussianBlur(radius=13))
    image = Image.alpha_composite(image, cloud)

    # 3. 层叠山脊：越远越亮越淡（大气透视）
    layer_count = secrets.randbelow(2) + 4
    for index in range(layer_count):
        depth = index / (layer_count - 1)          # 0 = 最远
        base_y = height * (0.44 + depth * 0.40)
        amplitude = height * (0.16 - depth * 0.06)
        ridge = _ridge_points(width, base_y, amplitude, peaks=secrets.randbelow(2) + 2)

        haze = (1 - depth) * 46                    # 远处叠加雾气
        hue = base_hue + 165 + secrets.randbelow(36)
        sat = 0.34 - depth * 0.10
        val = 0.78 - depth * 0.40
        color = _hsv(hue, sat, val)

        layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(layer)
        polygon = [(0, height)] + ridge + [(width, height)]
        draw.polygon(polygon, fill=color + (255,))
        if haze > 0:
            draw.polygon(polygon, fill=(255, 255, 255, int(haze)))
        layer = layer.filter(ImageFilter.GaussianBlur(radius=0.8 + (1 - depth) * 1.4))
        image = Image.alpha_composite(image, layer)

    # 4. 水平微光带（水面/雾面反光）
    sheen = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    sheen_draw = ImageDraw.Draw(sheen)
    for _ in range(secrets.randbelow(3) + 2):
        y = int(height * (0.55 + secrets.randbelow(40) / 100.0))
        thickness = secrets.randbelow(5) + 2
        sheen_draw.rectangle(
            [0, y, width, y + thickness],
            fill=_hsv(horizon_hue + 20, 0.10, 1.0) + (34,),
        )
    sheen = sheen.filter(ImageFilter.GaussianBlur(radius=2.4))
    image = Image.alpha_composite(image, sheen)

    # 5. 暗角
    vignette = Image.new('L', (width, height), 0)
    vig_draw = ImageDraw.Draw(vignette)
    vig_draw.ellipse(
        [-width * 0.22, -height * 0.32, width * 1.22, height * 1.32], fill=255
    )
    vignette = vignette.filter(ImageFilter.GaussianBlur(radius=width * 0.06))
    shade = Image.new('RGBA', (width, height), (8, 12, 20, 255))
    shade.putalpha(ImageChops.invert(vignette).point(lambda v: int(v * 0.42)))
    image = Image.alpha_composite(image, shade)

    # 6. 颗粒
    noise = Image.effect_noise((width, height), 16).convert('L')
    grain = Image.merge('RGBA', (noise, noise, noise, noise.point(lambda v: 20)))
    image = Image.alpha_composite(image, grain)

    # 7. 轻微提升色彩饱和度与对比，避免灰蒙
    result = image.convert('RGB')
    result = ImageEnhance.Color(result).enhance(1.16)
    result = ImageEnhance.Contrast(result).enhance(1.05)
    return result


_SUPERSAMPLE = 4

# ── 拼图形状比例（相对拼图块边长）──
_TAB_RATIO = 0.11          # 圆头 / 圆缺半径
_TAB_OFFSET_RATIO = 0.35   # 圆心相对主体边缘的偏移（决定颈部宽度）
_CORNER_RATIO = 0.045      # 主体四角圆角
_OUTLINE_PX = 1.6          # 白色描边宽度（最终像素）


@lru_cache(maxsize=8)
def _jigsaw_mask_big(big: int) -> Image.Image:
    """
    在高分辨率画布上绘制经典拼图形状。

    构成：
    - 圆角方形主体，四角只做轻微圆角，保持规整
    - 顶部一个圆头凸起（圆心略高于主体上边，形成收窄的颈部）
    - 左侧一个同尺寸圆缺（圆心略偏入主体，形成收窄的开口）

    凸起与凹口的几何完全对称，因此无论旋转到哪一边，观感都一致。
    """
    mask = Image.new('L', (big, big), 0)
    draw = ImageDraw.Draw(mask)

    tab = int(round(big * _TAB_RATIO))                 # 圆头 / 圆缺半径
    offset = tab * _TAB_OFFSET_RATIO                   # 圆心相对主体边缘的偏移
    inset = int(round(tab + offset))                   # 保证圆头完整落在画布内

    left = top = inset
    right = bottom = big - inset - 1
    body = right - left
    radius = max(1, int(round(body * _CORNER_RATIO)))

    # 主体
    draw.rounded_rectangle([left, top, right, bottom], radius=radius, fill=255)

    # 顶部凸起（圆心在主体上边之上，露出一段窄颈）
    cx = (left + right) / 2
    knob_cy = top - offset
    draw.ellipse([cx - tab, knob_cy - tab, cx + tab, knob_cy + tab], fill=255)

    # 左侧凹口（与凸起同半径，圆心偏入主体形成窄开口）
    cy = (top + bottom) / 2
    socket_cx = left + offset
    draw.ellipse(
        [socket_cx - tab, cy - tab, socket_cx + tab, cy + tab], fill=0
    )

    return mask


@lru_cache(maxsize=8)
def _jigsaw_mask(size: int) -> Image.Image:
    """抗锯齿拼图蒙版（缩小到最终尺寸）。"""
    big = size * _SUPERSAMPLE
    return _jigsaw_mask_big(big).resize((size, size), Image.LANCZOS)


@lru_cache(maxsize=8)
def _jigsaw_outline(size: int, width_px: float = _OUTLINE_PX) -> Image.Image:
    """
    生成描边环（抗锯齿）。

    形态学差分的环宽 = 2 × pad，因此 pad 取 width_px / 2，
    否则描边会是期望宽度的两倍（此前 4px 的粗边即由此而来）。
    """
    big = size * _SUPERSAMPLE
    pad = max(1, int(round(width_px * _SUPERSAMPLE / 2)))

    canvas = Image.new('L', (big + pad * 2, big + pad * 2), 0)
    canvas.paste(_jigsaw_mask_big(big), (pad, pad))

    kernel = pad * 2 + 1
    dilated = canvas.filter(ImageFilter.MaxFilter(kernel))
    eroded = canvas.filter(ImageFilter.MinFilter(kernel))
    ring = ImageChops.subtract(dilated, eroded)

    ring = ring.crop((pad, pad, pad + big, pad + big))
    return ring.resize((size, size), Image.LANCZOS)


def _render_piece(
    size: int,
    fill: Tuple[int, int, int, int],
    stroke: Tuple[int, int, int, int],
    rotate_deg: float = 0.0,
    stroke_width: float = _OUTLINE_PX,
) -> Image.Image:
    """渲染单个拼图块（纯色），可选旋转。"""
    layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    layer.paste(Image.new('RGBA', (size, size), fill), (0, 0), _jigsaw_mask(size))
    if stroke[3] > 0:
        layer.paste(
            Image.new('RGBA', (size, size), stroke),
            (0, 0),
            _jigsaw_outline(size, stroke_width),
        )
    if abs(rotate_deg) > 0.5:
        layer = layer.rotate(rotate_deg, expand=True, resample=Image.BICUBIC)
    return layer


def _paste_centered(canvas: Image.Image, piece: Image.Image, cx: int, cy: int) -> None:
    """把拼图块以 (cx, cy) 为中心贴到画布上（自动裁剪越界部分）。"""
    left = int(round(cx - piece.width / 2))
    top = int(round(cy - piece.height / 2))
    canvas.paste(piece, (left, top), piece)


# 干扰块允许的旋转角度：只用直角旋转，看起来像自然摆放的拼图块
_DECOY_ROTATIONS = (0, 90, 180, 270)


def _draw_decoys(
    width: int,
    height: int,
    size: int,
    gap_x: int,
    gap_y: int,
    count: int,
) -> Image.Image:
    """
    生成混淆拼块图层。

    干扰块 = 半透明白填充 + 白色描边，位置随机且避开真实缺口。
    作用是让人无法只靠「找到白色轮廓」直接定位缺口。
    """
    layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))

    placed: List[Tuple[int, int]] = []
    avoid_r = size * 1.7
    margin = int(round(size * 0.62))
    span_x = max(1, width - margin * 2)
    span_y = max(1, height - margin * 2)

    attempts = 0
    while len(placed) < count and attempts < count * 60:
        attempts += 1
        cx = margin + secrets.randbelow(span_x)
        cy = margin + secrets.randbelow(span_y)

        if abs(cx - (gap_x + size / 2)) < avoid_r and abs(cy - (gap_y + size / 2)) < avoid_r:
            continue
        # 避开右上角工具栏，避免干扰块被按钮压住
        if cx > width - size * 2.4 and cy < size * 1.6:
            continue
        # 避开拼图块的起始位置（左上角、与缺口同高），避免与滑块重叠
        if cx < size * 1.5 and abs(cy - (gap_y + size / 2)) < size * 1.25:
            continue
        if any(abs(cx - px) < size * 1.3 and abs(cy - py) < size * 1.3 for px, py in placed):
            continue

        angle = _DECOY_ROTATIONS[secrets.randbelow(len(_DECOY_ROTATIONS))]
        piece = _render_piece(
            size,
            fill=(255, 255, 255, 52),
            stroke=(255, 255, 255, 215),
            rotate_deg=angle,
            stroke_width=_OUTLINE_PX,
        )
        _paste_centered(layer, piece, cx, cy)
        placed.append((cx, cy))

    return layer


def _encode_png(image: Image.Image) -> str:
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return base64.b64encode(buffer.getvalue()).decode('ascii')


def generate_slide_captcha() -> Tuple[str, str, float, float, float]:
    """
    生成滑动拼图验证码（含混淆拼块）。

    Returns:
        (bg_base64, piece_base64, target_x, target_y, piece_ratio)
        - bg_base64: 带真实缺口 + 若干干扰拼块的背景图（不含 data URL 前缀）
        - piece_base64: 真正需要拖动的拼图块（RGBA，透明背景）
        - target_x: 缺口左边界横坐标，归一化到 [0, 1]
        - target_y: 缺口上边界纵坐标，归一化到 [0, 1]
        - piece_ratio: 拼图块边长 / 图片宽度
    """
    width = CAPTCHA_IMAGE_WIDTH
    height = CAPTCHA_IMAGE_HEIGHT
    size = SLIDE_PIECE_SIZE

    raw_background = _make_background(width, height).convert('RGBA')
    background = raw_background.copy()

    # 缺口位置：左侧留出滑块起点区域，四周留安全边距
    min_x = 80
    max_x = width - size - 16
    if max_x <= min_x:
        min_x, max_x = 0, max(0, width - size)
    gap_x = min_x + secrets.randbelow(max_x - min_x + 1)
    gap_y = 12 + secrets.randbelow(max(1, height - size - 24))

    mask = _jigsaw_mask(size)
    outline = _jigsaw_outline(size)

    # 1. 混淆拼块（先画，保证真实缺口的描边始终在最上层）
    decoy_layer = _draw_decoys(width, height, size, gap_x, gap_y, count=3)
    background = Image.alpha_composite(background, decoy_layer)

    # 2. 缺口：用该处原图模糊压暗后回填，形成自然的凹陷阴影（而非贴一块纯黑）
    hole_crop = raw_background.crop((gap_x, gap_y, gap_x + size, gap_y + size))
    hole_crop = hole_crop.filter(ImageFilter.GaussianBlur(radius=1.6))
    hole_crop = ImageEnhance.Brightness(hole_crop).enhance(0.52)
    hole_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    hole_layer.paste(hole_crop, (gap_x, gap_y), mask)
    background = Image.alpha_composite(background, hole_layer)

    # 3. 缺口描白边（与干扰块的描边同宽，避免被一眼分辨）
    outline_layer = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    outline_layer.paste(
        Image.new('RGBA', (size, size), (255, 255, 255, 238)), (gap_x, gap_y), outline
    )
    background = Image.alpha_composite(background, outline_layer)

    # 4. 从挖洞前的原图裁出拼图块，保证与缺口像素完全一致
    piece = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    crop = raw_background.crop((gap_x, gap_y, gap_x + size, gap_y + size))
    piece.paste(crop, (0, 0), mask)
    piece.paste(
        Image.new('RGBA', (size, size), (255, 255, 255, 242)), (0, 0), outline
    )

    return (
        _encode_png(background),
        _encode_png(piece),
        round(gap_x / width, 6),
        round(gap_y / height, 6),
        round(size / width, 6),
    )


def validate_slide_offset(
    target_x: float,
    submitted_x: float,
    tolerance_px: int = SLIDE_TOLERANCE_PX,
    image_width: int = CAPTCHA_IMAGE_WIDTH,
) -> bool:
    """
    校验拖动后的水平位置是否与缺口对齐。

    容差按原图像素换算，不由前端传入。
    """
    if not isinstance(submitted_x, (int, float)):
        return False
    if not (0.0 <= submitted_x <= 1.0):
        return False
    tolerance = tolerance_px / float(image_width)
    return abs(float(target_x) - float(submitted_x)) <= tolerance


def validate_slide_track(track: List[dict]) -> Tuple[bool, str]:
    """
    校验拖动轨迹的真人特征。

    规则（任一不满足即判为机器行为）：
    1. 采样点数量不少于 SLIDE_TRACK_MIN_POINTS
    2. 总拖动时长在 [200ms, 60s] 之间
    3. 横向位置至少有 3 个不同取值（排除「一步跳到终点」）
    4. 纵向坐标不能全程完全一致且耗时极短（典型脚本直线匀速特征）

    Returns:
        (是否通过, 失败原因)
    """
    if not isinstance(track, list) or len(track) < SLIDE_TRACK_MIN_POINTS:
        return False, 'track_too_short'

    xs: List[float] = []
    ys: List[float] = []
    ts: List[float] = []

    for point in track:
        if not isinstance(point, dict):
            return False, 'track_invalid'
        x, y, t = point.get('x'), point.get('y'), point.get('t')
        if not all(isinstance(value, (int, float)) for value in (x, y, t)):
            return False, 'track_invalid'
        xs.append(float(x))
        ys.append(float(y))
        ts.append(float(t))

    duration = ts[-1] - ts[0]
    if duration < SLIDE_TRACK_MIN_DURATION_MS:
        return False, 'track_too_fast'
    if duration > SLIDE_TRACK_MAX_DURATION_MS:
        return False, 'track_too_slow'

    if len({round(value, 2) for value in xs}) < 3:
        return False, 'track_no_movement'

    if not all(ts[i] <= ts[i + 1] for i in range(len(ts) - 1)):
        return False, 'track_time_reversed'

    y_span = max(ys) - min(ys)
    if y_span == 0 and duration < 800:
        return False, 'track_perfectly_straight'

    return True, 'ok'
