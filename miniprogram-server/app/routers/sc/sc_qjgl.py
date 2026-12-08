"""
弃降管理（sc_qjgl）API 路由
提供 CRUD + 文件上传/下载接口 + 身份证 OCR 识别代理，对接微信小程序前端
"""
import json
import os
import re
from typing import Iterator

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db, SharedSessionLocal
from ...models.user import User
from ...schemas.sc.sc_qjgl import (
    IdcardRecognizeRequest,
    ScQjgl as ScQjglSchema,
    ScQjglCreate,
    ScQjglPageResponse,
    ScQjglUpdate,
)
from ...services.auth_service import get_current_user
from ...services.sc.sc_qjgl.sc_qjgl_service import (
    IMGS_DIR,
    VIDEO_DIR,
    create_sc_qjgl,
    delete_sc_qjgl,
    get_sc_qjgl,
    idcard_recognize_proxy,
    list_sc_qjgl,
    resubmit_sc_qjgl,
    update_sc_qjgl,
    upload_image,
    upload_video,
)

# ── 安全辅助 ──

# 允许的内部 URL 前缀（白名单）
_ALLOWED_URL_PREFIXES = (
    "/sc_qjgl/files/",
    "/sc_ckxs/files/",
    "/data/avatar/",
    "/avatar/",
)

_EXTERNAL_URL_RE = re.compile(r'^(https?://|//)', re.IGNORECASE)


def _is_external_url(value: str) -> bool:
    """检测是否为外部 URL（禁止外域链接写入数据库）

    安全：防止用户通过 API 直接写入外域 URL 导致 token 外发风险。
    """
    if not value:
        return False
    # 绝对 HTTP URL -> 拒绝
    if _EXTERNAL_URL_RE.match(value):
        return True
    # 非内部路径 -> 拒绝（如 data:, javascript:, file: 等）
    if value.startswith("/"):
        return False
    # 其他未知格式 -> 拒绝
    return True


def _iter_url_values(value: str) -> Iterator[str]:
    """拆出字段里的每个 URL

    `image_paths` 是 JSON 数组字符串（如 `["/sc_qjgl/files/imgs/a.jpg"]`），
    不能整体交给 `_is_external_url` 判断，否则会因首字符是 `[` 被误判成外域链接。
    """
    text = (value or "").strip()
    if text.startswith("["):
        try:
            items = json.loads(text)
        except (TypeError, ValueError):
            yield text
            return
        if isinstance(items, list):
            yield from (item for item in items if isinstance(item, str))
            return
    yield text


router = APIRouter(
    prefix="/sc_qjgl",
    tags=["sc_qjgl"],
    responses={404: {"description": "Not found"}},
)


# ──────────────────────────────── 查询 ────────────────────────────────

@router.get("/", response_model=ScQjglPageResponse, response_model_by_alias=False)
def read_list(
    keyword: str | None = Query(default=None, description="关键词（工单号/本网号码/客户姓名）"),
    submitter_phone: str | None = Query(default=None, description="提交人手机号精确过滤"),
    work_order_status: str | None = Query(default=None, description="工单状态精确过滤"),
    page_num: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """分页查询弃降管理登记列表"""
    _ = current_user
    return list_sc_qjgl(
        db,
        page_num=page_num,
        page_size=page_size,
        keyword=keyword,
        submitter_phone=submitter_phone,
        work_order_status=work_order_status,
    )


@router.get("/{row_id}", response_model=ScQjglSchema, response_model_by_alias=False)
def read_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """根据ID获取单条记录"""
    _ = current_user
    row = get_sc_qjgl(db, row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    return row


# ──────────────────────────────── 新增 / 修改 / 删除 ────────────────────────────────

@router.post("/", response_model=ScQjglSchema, response_model_by_alias=False)
def create_item(
    data: ScQjglCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """创建弃降管理登记记录

    提交人姓名和手机号由后端根据当前登录用户自动填充，
    优先使用真实姓名（real_name），其次昵称（nickname），最后用户名（username）
    """
    # 自动填充提交人信息：后端根据鉴权用户写入冗余快照
    submitter_name = current_user.real_name or current_user.nickname or ""
    if not submitter_name and current_user.phone and current_user.phone != "用户":
        submitter_name = current_user.phone
    submitter_phone = current_user.phone or ""
    data.submitter_name = submitter_name
    data.submitter_phone = submitter_phone

    # 根据提交人手机号反查所属部门（branch_name）
    if submitter_phone and not data.branch_name:
        try:
            shared_db = SharedSessionLocal()
            try:
                result = shared_db.execute(
                    text("""
                        SELECT d.dept_full_name
                        FROM sys_user u
                        JOIN sys_dept d ON u.dept_id = d.dept_id AND d.del_flag = '0'
                        WHERE u.phonenumber = :phone AND u.del_flag = '0'
                        LIMIT 1
                    """),
                    {"phone": submitter_phone.strip()},
                )
                row = result.fetchone()
                if row:
                    data.branch_name = row[0]
            finally:
                shared_db.close()
        except Exception:
            pass  # 查询失败不阻断创建流程

    try:
        return create_sc_qjgl(db, data)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"创建失败: {str(e)}")


@router.put("/{row_id}", response_model=ScQjglSchema, response_model_by_alias=False)
def update_item(
    row_id: int,
    data: ScQjglUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新弃降管理登记记录（支持部分字段）

    安全：仅允许记录提交人本人修改，验证 submitter_phone == current_user.phone
    """
    # 服务端鉴权：校验记录归属（禁止修改他人记录）
    existing = get_sc_qjgl(db, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    if existing.submitter_phone and existing.submitter_phone != (current_user.phone or ""):
        raise HTTPException(status_code=403, detail="无权修改他人记录")

    # 防止外部 URL 写入：拒绝非内部路径的 URL 字段
    # image_paths 为 JSON 数组字符串，需逐个元素校验
    for field_name in ("video_path", "image_paths"):
        val = getattr(data, field_name, None)
        if not val or not isinstance(val, str):
            continue
        if any(_is_external_url(url) for url in _iter_url_values(val)):
            raise HTTPException(status_code=400, detail=f"禁止写入外部 URL: {field_name}")

    try:
        row = update_sc_qjgl(db, row_id, data)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"更新失败: {str(e)}")
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    return row


@router.delete("/{row_id}")
def delete_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """删除弃降管理登记记录

    安全：仅允许记录提交人本人删除
    """
    # 服务端鉴权：校验记录归属（禁止删除他人记录）
    existing = get_sc_qjgl(db, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    if existing.submitter_phone and existing.submitter_phone != (current_user.phone or ""):
        raise HTTPException(status_code=403, detail="无权删除他人记录")

    try:
        ok = delete_sc_qjgl(db, row_id)
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"删除失败: {str(e)}")
    if not ok:
        raise HTTPException(status_code=404, detail="记录不存在")
    return {"message": "删除成功"}


@router.post("/{row_id}/resubmit")
def resubmit_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """重新提交被拒绝的弃降管理工单（小程序端"重新提交"）

    **原单原地重提**（2026-11-25 起）：不删除记录，只把同一条工单的
    work_order_status 回退为「待管理员审批」（不重跑 OCR 自动审核），
    清空 return_reason / reviewer_name，并还原关联 WiFi 点位（任务进行中）。
    工单号、id、创建时间全部保留，小程序随后用 PUT /sc_qjgl/{id}
    覆盖新的照片/视频与表单字段即可（旧附件由 PUT 时自动清理）。
    仅限工单提交人本人操作，且工单状态必须为"已拒绝/已驳回"。

    成功响应:
    {
        "code": 200,
        "message": "工单已重新开放，请修改后再次提交",
        "data": {
            "record_id": 123, "work_order_no": "SC_QJBB...",
            "work_order_status": "待管理员审批",
            "wifi_data_id": 23282, "task_status": "任务进行中"
        }
    }
    """
    try:
        data = resubmit_sc_qjgl(db, row_id, current_user.phone or "")
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"重新提交失败: {str(e)}")
    return {
        "code": 200,
        "message": "工单已重新开放，请修改后再次提交",
        "data": data,
    }


# ──────────────────────────────── 文件上传 ────────────────────────────────

@router.post("/upload/video")
async def upload_video_api(
    file: UploadFile = File(..., description="现场视频文件（仅视频格式）"),
    _user: User = Depends(get_current_user),
):
    """
    上传现场视频 - 仅允许视频格式（mp4/mov/avi/webm/mkv/mpg/3gp）
    返回: {"url": "/sc_qjgl/files/video/xxx.mp4"}（鉴权下载路径）
    """
    url = await upload_video(file)
    return {"url": url}


@router.post("/upload/image")
async def upload_image_api(
    file: UploadFile = File(..., description="现场照片文件（仅图片格式）"),
    _user: User = Depends(get_current_user),
):
    """
    上传现场照片 - 仅允许图片格式（jpg/png/gif/webp/bmp）
    返回: {"url": "/sc_qjgl/files/imgs/xxx.jpg"}（鉴权下载路径）
    """
    url = await upload_image(file)
    return {"url": url}


# ──────────────────────────────── 文件下载（鉴权） ────────────────────────────────

def _safe_filename(filename: str) -> str:
    """防止路径穿越攻击：只取文件名部分，拒绝含 / 或 .. 的非法请求"""
    filename = os.path.basename(filename)
    if not filename or filename in (".", ".."):
        raise HTTPException(status_code=400, detail="非法文件名")
    return filename


_RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")
_VIDEO_MIME_TYPES = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".avi": "video/x-msvideo",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".mpg": "video/mpeg",
    ".mpeg": "video/mpeg",
    ".3gp": "video/3gpp",
}
_STREAM_CHUNK = 1024 * 1024


def _iter_file_range(path: str, start: int, length: int) -> Iterator[bytes]:
    """按块读取文件指定区间，避免大视频一次性读进内存"""
    with open(path, "rb") as fh:
        fh.seek(start)
        remaining = length
        while remaining > 0:
            chunk = fh.read(min(_STREAM_CHUNK, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _video_response(request: Request, file_path: str):
    """返回支持 HTTP Range 的视频响应

    WHY: Starlette 0.38 的 FileResponse 不处理 Range 头，
      · iOS / Safari 的 <video> 需要 206 才能播放；
      · 小程序 / 浏览器拖动进度条会退回从头下载。
    这里手动实现单区间 206 Partial Content，并声明 Accept-Ranges。

    WHY ETag + no-cache（2026-12-04）: 后台转码是把视频**同名覆盖**（HEVC → H.264），
    原来用 ``Cache-Control: private, max-age=3600`` 会让浏览器在 1 小时内完全不发
    请求、继续播旧的 HEVC 字节 —— 于是「已经转码了但前端还是黑屏」。
    改法：给每个文件发 ETag（mtime_ns + size），缓存策略改成 ``no-cache``：
    浏览器每次都带 If-None-Match 来验证，未变时返回 304（几乎零开销），
    文件一旦被覆盖 ETag 就变，浏览器立刻重新下载。
    """
    file_size = os.path.getsize(file_path)
    stat = os.stat(file_path)
    etag = '"%x-%x"' % (stat.st_mtime_ns, file_size)
    cache_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-cache",
        "ETag": etag,
    }
    # WHY 只对「无 Range」的请求做 304：媒体元素会并发发多个 Range 请求，
    # 若这些请求带 If-None-Match 而被回以 304（没有 body），浏览器就取不到
    # 分段数据，表现为视频加载不出来 / 整片黑屏。304 只用于整文件条件请求。
    if (
        not request.headers.get("range")
        and request.headers.get("if-none-match") == etag
    ):
        return Response(status_code=304, headers=cache_headers)

    media_type = _VIDEO_MIME_TYPES.get(
        os.path.splitext(file_path)[1].lower(), "application/octet-stream"
    )
    range_header = request.headers.get("range")
    match = _RANGE_RE.match(range_header) if range_header else None

    if not match:
        return StreamingResponse(
            _iter_file_range(file_path, 0, file_size),
            media_type=media_type,
            headers={
                "Content-Length": str(file_size),
                **cache_headers,
            },
        )

    start_raw, end_raw = match.group(1), match.group(2)
    if start_raw:
        start = int(start_raw)
        end = int(end_raw) if end_raw else file_size - 1
    else:
        # bytes=-N：请求末尾 N 字节
        suffix = int(end_raw or 0)
        start = max(file_size - suffix, 0)
        end = file_size - 1

    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        return StreamingResponse(
            iter(()),
            status_code=416,
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    length = end - start + 1
    return StreamingResponse(
        _iter_file_range(file_path, start, length),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(length),
            **cache_headers,
        },
    )


@router.get("/files/video/{filename}")
def download_video(
    filename: str,
    request: Request,
    _user: User = Depends(get_current_user),
):
    """
    下载现场视频文件（需鉴权，支持 Range 边下边播）
    """
    safe_name = _safe_filename(filename)
    file_path = os.path.join(VIDEO_DIR, safe_name)
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="文件不存在")
    return _video_response(request, file_path)


@router.get("/files/imgs/{filename}")
def download_image(
    filename: str,
    _user: User = Depends(get_current_user),
):
    """
    下载现场照片文件（需鉴权）
    """
    safe_name = _safe_filename(filename)
    file_path = os.path.join(IMGS_DIR, safe_name)
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(file_path)


# ──────────────────────────────── 身份证 OCR 识别代理 ────────────────────────────────

@router.post("/idcard/recognize")
async def idcard_recognize(
    data: IdcardRecognizeRequest,
    _user: User = Depends(get_current_user),
):
    """
    身份证 OCR 识别代理接口

    接收前端 Base64 编码的身份证图片，代理转发到 Ecloud 平台进行 OCR 识别，
    透传 Ecloud 原始响应（包含姓名、性别、民族、住址、身份证号等字段）供前端解析。

    接口地址：POST /api/sc_qjgl/idcard/recognize
    请求体：{ "image": "base64..." }
    """
    return await idcard_recognize_proxy(data.image)
