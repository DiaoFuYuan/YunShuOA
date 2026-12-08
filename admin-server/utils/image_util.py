"""
图片压缩工具 — 将上传图片压缩到指定大小以内
"""
import io
import logging
from typing import Tuple

from PIL import Image

logger = logging.getLogger(__name__)

# 常见图片的 magic bytes 签名
IMAGE_MAGIC_BYTES = {
    b'\xff\xd8\xff': 'jpeg',
    b'\x89PNG\r\n\x1a\n': 'png',
    b'RIFF': 'webp',  # RIFF....WEBP
}

MAX_DIMENSION = 2048  # 超此尺寸等比缩放
JPEG_QUALITIES = [85, 70, 50]  # 渐进降质量


def _guess_format_from_bytes(data: bytes) -> str | None:
    """通过 magic bytes 检测图片格式"""
    for magic, fmt in IMAGE_MAGIC_BYTES.items():
        if data.startswith(magic):
            if fmt == 'webp' and len(data) >= 12 and data[8:12] == b'WEBP':
                return 'webp'
            if fmt != 'webp':
                return fmt
    return None


def _get_target_format(img: Image.Image, original_format: str | None) -> str:
    """确定输出格式：有透明通道的 PNG 保留 PNG，其余统一转 JPEG"""
    if original_format and original_format.lower() in ('png', 'webp'):
        if img.mode in ('RGBA', 'PA', 'LA') or (img.mode == 'P' and 'transparency' in img.info):
            return 'PNG'
    return 'JPEG'


def compress_image(file_bytes: bytes, max_size_mb: float = 2.0) -> Tuple[bytes, str]:
    """
    压缩图片到指定大小以内

    Args:
        file_bytes: 原始图片字节
        max_size_mb: 最大文件大小（MB），默认 2MB

    Returns:
        (compressed_bytes, format_extension) 如 (b'...', 'jpg')
    """
    max_size = int(max_size_mb * 1024 * 1024)

    # 先检测格式
    original_format = _guess_format_from_bytes(file_bytes)

    # 如果原始文件已经小于限制，且格式可识别，直接返回
    if len(file_bytes) <= max_size and original_format:
        ext = 'jpg' if original_format in ('jpeg',) else original_format
        return file_bytes, ext

    try:
        img = Image.open(io.BytesIO(file_bytes))
    except Exception as e:
        logger.warning(f"图片解析失败，返回原始数据: {e}")
        return file_bytes, original_format or 'jpg'

    # 尺寸缩放：长边超过 MAX_DIMENSION 时等比缩小
    w, h = img.size
    if max(w, h) > MAX_DIMENSION:
        ratio = MAX_DIMENSION / max(w, h)
        new_size = (int(w * ratio), int(h * ratio))
        img = img.resize(new_size, Image.LANCZOS)
        logger.info(f"图片尺寸从 {w}x{h} 缩放至 {new_size[0]}x{new_size[1]}")

    # 转换 RGBA → RGB（JPEG 不支持透明通道）
    target_format = _get_target_format(img, original_format)

    if target_format == 'JPEG' and img.mode in ('RGBA', 'P', 'LA'):
        background = Image.new('RGB', img.size, (255, 255, 255))
        if img.mode == 'P':
            img = img.convert('RGBA')
        if img.mode == 'RGBA':
            background.paste(img, mask=img.split()[3])
        elif img.mode == 'LA':
            background.paste(img, mask=img.split()[1])
        else:
            background.paste(img)
        img = background

    # 渐进降质量压缩
    for quality in JPEG_QUALITIES:
        buf = io.BytesIO()
        save_format = 'JPEG' if target_format == 'JPEG' else 'PNG'
        save_kwargs = {'format': save_format, 'optimize': True}
        if save_format == 'JPEG':
            save_kwargs['quality'] = quality

        img.save(buf, **save_kwargs)
        compressed = buf.getvalue()

        if len(compressed) <= max_size:
            ext = 'jpg' if save_format == 'JPEG' else 'png'
            logger.info(f"图片压缩完成: {len(file_bytes)} → {len(compressed)} bytes, quality={quality}")
            return compressed, ext

    # 最低质量仍超标，返回最后一次压缩结果
    ext = 'jpg' if target_format == 'JPEG' else 'png'
    logger.warning(f"图片压缩后仍超限: {len(compressed)} bytes (limit={max_size})")
    return compressed, ext
