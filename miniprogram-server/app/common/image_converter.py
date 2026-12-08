"""
图片格式兼容转换（HEIC/HEIF → JPEG）

WHY (2026-09-23):
    iPhone 拍摄或截图的照片默认为 HEIC，但微信小程序上传时往往带 `.jpg` 扩展名与
    `image/jpeg` MIME，形成"看起来是 JPG、实际是 HEIC"的文件。OpenCV（cv2.imread）
    与浏览器均不支持 HEIC，导致两类问题：
      1. OCR 自动审核一直抛 `Image read Error`，该类工单永远无法自动审核
         （连续失败 3 次后转入「待管理员审批」，只能人工处理）；
      2. 管理台 / 小程序无法预览附件。
    因此在**上传落盘前**统一转码为 JPEG，从源头消除该问题。

依赖:
    pillow-heif —— 注册为 Pillow 的 HEIF opener。
    版本约束：pillow-heif 1.x 要求 pillow>=11.1.0，与本项目锁定的
    `Pillow==11.0.0` 冲突，故使用 `pillow-heif==0.22.0`（要求 pillow>=10.1.0）。
"""
from __future__ import annotations

import io
import logging

logger = logging.getLogger(__name__)

# ISO-BMFF 的 major_brand 白名单（ftyp box 的第 9-12 字节）
# heic/heix/hevc/hevx = HEIC；mif1/msf1 = 通用 HEIF；heim/heis/hevm/hevs = 多图 HEIF
_HEIF_BRANDS = frozenset({
    b"heic", b"heix", b"hevc", b"hevx",
    b"heim", b"heis", b"hevm", b"hevs",
    b"mif1", b"msf1",
})

_heif_opener_ready: bool | None = None


def _ensure_heif_opener() -> bool:
    """惰性注册 pillow-heif 为 Pillow 的 HEIF opener。不可用时返回 False（不抛异常）。"""
    global _heif_opener_ready
    if _heif_opener_ready is not None:
        return _heif_opener_ready
    try:
        import pillow_heif

        pillow_heif.register_heif_opener()
        _heif_opener_ready = True
        logger.info("pillow-heif 已注册（版本 %s），支持 HEIC 转码", pillow_heif.__version__)
    except Exception as exc:  # noqa: BLE001 — 缺少可选依赖时降级，不影响其他格式上传
        _heif_opener_ready = False
        logger.warning("pillow-heif 不可用，HEIC 图片将无法转码: %s", exc)
    return _heif_opener_ready


def is_heif(data: bytes) -> bool:
    """按 ISO-BMFF 魔数判断是否为 HEIC/HEIF

    文件头结构: [4字节 box size]["ftyp"][4字节 major_brand]...
    例如 HEIC: 00 00 00 18 66 74 79 70 68 65 69 63 ...
    """
    return (
        len(data) >= 12
        and data[4:8] == b"ftyp"
        and data[8:12] in _HEIF_BRANDS
    )


def convert_heif_to_jpeg(data: bytes, quality: int = 92) -> bytes | None:
    """HEIC/HEIF 字节流转 JPEG 字节流。失败或依赖不可用时返回 None。"""
    if not _ensure_heif_opener():
        return None
    try:
        from PIL import Image

        with Image.open(io.BytesIO(data)) as image:
            image.load()
            # HEIC 可能带 Alpha（HEIF 支持透明），JPEG 不支持，统一转 RGB
            rgb = image.convert("RGB")
            buffer = io.BytesIO()
            rgb.save(buffer, format="JPEG", quality=quality)
            return buffer.getvalue()
    except Exception as exc:  # noqa: BLE001
        logger.warning("HEIC 转 JPEG 失败: %s", exc)
        return None


def normalize_image_bytes(
    data: bytes,
    max_bytes: int | None = None,
    quality: int = 92,
) -> tuple[bytes, str]:
    """归一化上传的图片字节流：HEIC/HEIF → JPEG，其他格式原样返回。

    Args:
        data:      原始字节流
        max_bytes: 转码后允许的最大字节数（超出时自动降低 JPEG 质量重试）
        quality:   初始 JPEG 质量

    Returns:
        (字节流, 建议扩展名)。第二个元素非空表示发生了转码，调用方应据此改写扩展名。
        非 HEIC 或转码失败（缺依赖/解码异常）时返回 (原数据, "")，保持原有行为。
    """
    if not is_heif(data):
        return data, ""

    if not _ensure_heif_opener():
        # 依赖缺失：原样放行，由调用方按原扩展名保存（后续 OCR 会失败并转人工）
        return data, ""

    result: bytes | None = None
    for level in (quality, 82, 72):
        result = convert_heif_to_jpeg(data, quality=level)
        if result is None:
            return data, ""
        if max_bytes is None or len(result) <= max_bytes:
            logger.info(
                "HEIC 已转码为 JPEG（quality=%d，%d → %d 字节）", level, len(data), len(result)
            )
            return result, ".jpg"

    # 最低质量仍超出限制：仍返回最小结果，由调用方决定是否拒绝
    logger.warning("HEIC 转码后仍超出 %s 字节上限，返回最低质量结果", max_bytes)
    return result or data, ".jpg"
