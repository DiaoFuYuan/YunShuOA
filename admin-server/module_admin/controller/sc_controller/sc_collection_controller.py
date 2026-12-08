"""
收集模块附件读取接口

真实文件落在 SC_COLLECTION_UPLOAD_DIR（默认 /opt/yunshuoa/xcx_data/sc），
与 Functions_web 共用同一目录。管理端通过本接口以 Dash 登录态鉴权读取文件，
避免跨服务直接暴露文件路径或签名 URL。

返回相对路径（前端用 buildApiUrl 拼接部署前缀）：
    /sc/system/sc_collection/file/{file_id}
"""
import os
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from config.get_db import get_db
from module_admin.service.sc_service.sc_collection_service import ScCollectionService
from module_admin.service.sys_service.login_service import LoginService
from utils.log_util import logger

scCollectionController = APIRouter(
    prefix='/system/sc_collection', dependencies=[Depends(LoginService.get_current_user)]
)


# 流式读取分片大小（视频拖动进度条时避免一次性读入整个文件）
_RANGE_CHUNK_SIZE = 1024 * 1024


def _build_content_disposition(disposition: str, filename: str) -> str:
    """构造兼容中文文件名的 Content-Disposition 头（RFC 5987）。"""
    fallback = filename.encode('ascii', 'ignore').decode('ascii') or 'file'
    return (
        f"{disposition}; filename=\"{fallback}\"; "
        f"filename*=UTF-8''{quote(filename)}"
    )


def _iter_file_range(path: str, start: int, end: int):
    """按分片读取文件的 [start, end] 区间（含两端）。"""
    with open(path, 'rb') as handle:
        handle.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            chunk = handle.read(min(_RANGE_CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _parse_range_header(range_header: str, file_size: int) -> tuple[int, int] | None:
    """解析单区间 Range 头，返回 (start, end)；非法或多区间返回 None。"""
    raw = (range_header or '').strip()
    if not raw.lower().startswith('bytes='):
        return None
    spec = raw[6:].strip()
    if ',' in spec:  # 多区间不支持，退化为整文件响应
        return None
    if '-' not in spec:
        return None
    start_text, _, end_text = spec.partition('-')
    try:
        if start_text == '':  # "bytes=-500" 表示最后 500 字节
            suffix = int(end_text)
            if suffix <= 0:
                return None
            start = max(file_size - suffix, 0)
            end = file_size - 1
        else:
            start = int(start_text)
            end = int(end_text) if end_text else file_size - 1
    except ValueError:
        return None
    if start < 0 or start >= file_size or end < start:
        return None
    return start, min(end, file_size - 1)


@scCollectionController.get('/file/{file_id}')
async def get_collection_file(
    file_id: str,
    range_header: str | None = Header(default=None, alias='Range'),
    query_db: AsyncSession = Depends(get_db),
):
    """读取蓝军收集 / 取证收集附件原始内容（图片内联预览、视频流式播放、文档下载）

    - 图片/视频返回 ``Content-Disposition: inline``，浏览器可直接渲染，
      不会触发下载；
    - 文档返回 ``attachment``，点击即下载；
    - 支持 HTTP Range（206），<video> 可拖动进度条、按需加载。
    """
    absolute_path, row = await ScCollectionService.resolve_file_path(query_db, file_id)
    if row is None:
        raise HTTPException(status_code=404, detail='附件不存在')
    if absolute_path is None:
        logger.warning(f'附件文件缺失: file_id={file_id}')
        raise HTTPException(status_code=404, detail='附件文件已丢失')

    media_type = row.mime_type or 'application/octet-stream'
    filename = row.name or file_id
    # 图片与视频内联渲染，其余类型触发下载
    disposition = 'inline' if row.file_type in ('image', 'video') else 'attachment'
    content_disposition = _build_content_disposition(disposition, filename)
    cache_headers = {
        'Cache-Control': 'private, max-age=600',
        'Accept-Ranges': 'bytes',
        'Content-Disposition': content_disposition,
    }

    file_size = os.path.getsize(absolute_path)
    parsed_range = _parse_range_header(range_header, file_size) if range_header else None

    if parsed_range is None:
        if range_header:
            # 非法 Range 按 RFC 7233 返回 416
            raise HTTPException(
                status_code=416,
                detail='请求的字节范围不合法',
                headers={'Content-Range': f'bytes */{file_size}'},
            )
        return FileResponse(
            path=absolute_path,
            media_type=media_type,
            filename=filename,
            content_disposition_type=disposition,
            headers=cache_headers,
        )

    start, end = parsed_range
    partial_headers = dict(cache_headers)
    partial_headers['Content-Range'] = f'bytes {start}-{end}/{file_size}'
    partial_headers['Content-Length'] = str(end - start + 1)
    logger.info(f'附件分片读取: file_id={file_id} range={start}-{end}/{file_size}')
    return StreamingResponse(
        _iter_file_range(absolute_path, start, end),
        status_code=206,
        media_type=media_type,
        headers=partial_headers,
    )
