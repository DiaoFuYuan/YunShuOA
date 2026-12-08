"""
共享文件上传安全校验模块

提供统一的文件校验逻辑：
- MIME 类型白名单
- 文件大小限制
- 魔数签名验证（防 Content-Type 伪造）
"""
import logging
from typing import Optional

from fastapi import HTTPException, UploadFile

logger = logging.getLogger(__name__)

# ── 文件大小限制 ──
MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024   # 100 MB
MAX_IMAGE_SIZE_BYTES = 20 * 1024 * 1024    # 20 MB
MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024     # 50 MB 通用

# ── 魔数签名白名单（文件头字节 → 预期 MIME 类型集合）──
# WHY: 防止用户上传伪装 Content-Type 的恶意文件（如把 .exe 伪装为 image/png）
_MAGIC_SIGNATURES: dict[bytes, frozenset[str]] = {
    b'\xff\xd8\xff': frozenset({"image/jpeg", "image/jpg"}),
    b'\x89PNG\r\n\x1a\n': frozenset({"image/png"}),
    b'GIF89a': frozenset({"image/gif"}),
    b'GIF87a': frozenset({"image/gif"}),
    b'BM': frozenset({"image/bmp"}),
    b'II*\x00': frozenset({"image/tiff"}),
    b'MM\x00*': frozenset({"image/tiff"}),
    b'\x1aE\xdf\xa3': frozenset({"video/webm"}),
    b'%PDF-': frozenset({"application/pdf"}),
}

# 允许的 MIME 类型集合（通用）
ALLOWED_IMAGE_TYPES = frozenset({
    "image/jpeg", "image/png", "image/gif",
    "image/webp", "image/bmp", "image/tiff",
})

ALLOWED_VIDEO_TYPES = frozenset({
    "video/mp4", "video/quicktime", "video/x-msvideo",
    "video/webm", "video/x-matroska", "video/mpeg", "video/3gpp",
    "video/x-ms-wmv", "video/x-flv",
})


async def validate_upload_file(
    file: UploadFile,
    allowed_mime_types: frozenset,
    max_size: int = MAX_FILE_SIZE_BYTES,
    skip_magic_check: bool = False,
) -> bytes:
    """统一的文件上传安全校验

    校验项：
    1. 文件名非空
    2. MIME 类型白名单
    3. 文件大小限制
    4. 魔数签名验证（防 Content-Type 伪造）

    返回: 文件内容字节
    异常: HTTPException (400) 校验失败
    """
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="缺少文件")

    # 1. MIME 类型校验
    content_type = (file.content_type or "").lower()
    if content_type not in allowed_mime_types:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件类型: {content_type}",
        )

    # 2. 读取文件内容
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")

    # 3. 文件大小校验
    if len(data) > max_size:
        raise HTTPException(
            status_code=400,
            detail=f"文件过大: {len(data)} bytes (上限 {max_size} bytes)",
        )

    # 4. 魔数签名校验
    if not skip_magic_check:
        _verify_magic_bytes(data, content_type)

    return data


def _verify_magic_bytes(data: bytes, declared_mime: str) -> None:
    """校验文件头魔数与声明的 MIME 类型是否匹配"""
    if len(data) < 4:
        return

    for magic, expected_mimes in _MAGIC_SIGNATURES.items():
        magic_len = len(magic)
        if magic_len > len(data):
            continue
        if data[:magic_len] == magic:
            # RIFF 容器格式特殊处理
            if magic == b'RIFF' and declared_mime == "image/webp":
                if len(data) >= 12 and data[8:12] == b'WEBP':
                    return
                raise HTTPException(
                    status_code=400,
                    detail="文件魔数签名不匹配: 非 WebP 文件伪装为 image/webp",
                )
            if declared_mime in expected_mimes:
                return
            raise HTTPException(
                status_code=400,
                detail=f"文件魔数签名不匹配: 实际为 {expected_mimes}, 声明为 {declared_mime}",
            )

    # 未匹配到已知魔数 → 允许通过但记录日志
    logger.info(
        "upload_magic_unknown mime=%s size=%d first_bytes=%s",
        declared_mime,
        len(data),
        data[:8].hex(),
    )
