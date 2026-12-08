"""
宽带信息登记(sc_ckxs)API 路由
提供 CRUD + 文件上传/下载接口,对接微信小程序前端
"""
import mimetypes
import os
import re

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from ...core.database import SharedSessionLocal, get_biz_db as get_db
from ...models.user import User
from ...schemas.sc.sc_ckxs import (
    ScCkxs as ScCkxsSchema,
    ScCkxsCreate,
    ScCkxsPageResponse,
    ScCkxsUpdate,
)
from ...services.auth_service import get_current_user
from ...services.sc.sc_ckxs.sc_ckxs_service import (
    APP_IMGS_DIR,
    WCSB_IMGS_DIR,
    auto_audit_pending_ckxs,
    check_image_dup_before_create,
    create_sc_ckxs,
    delete_sc_ckxs,
    get_sc_ckxs,
    list_sc_ckxs,
    resubmit_sc_ckxs,
    update_sc_ckxs,
    upload_app_imgs,
    upload_inquiry_comparison,
)

# ── 安全辅助 ──

_EXTERNAL_URL_RE = re.compile(r'^(https?://|//)', re.IGNORECASE)


def _is_external_url(value: str) -> bool:
    """检测是否为外部 URL（禁止外域链接写入数据库）"""
    if not value:
        return False
    if _EXTERNAL_URL_RE.match(value):
        return True
    if value.startswith("/"):
        return False
    return True


def _resolve_branch_name(phone: str) -> str | None:
    """根据提交人手机号反查其所属完整部门路径（sys_user + sys_dept），作为 branch_name

    与 sc_qjgl 的创建逻辑保持一致；查询失败不阻断业务流程，返回 None。
    """
    if not phone or not phone.strip():
        return None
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
                {"phone": phone.strip()},
            )
            row = result.fetchone()
            return row[0] if row else None
        finally:
            shared_db.close()
    except Exception:
        return None  # 查询失败不阻断创建流程


router = APIRouter(
    prefix="/sc_ckxs",
    tags=["sc_ckxs"],
    responses={404: {"description": "Not found"}},
)

# 文件下载专用 router：无全局认证依赖，由端点内部自行校验 query token
# WHY: <video>/<img> 标签无法携带 Authorization header，只能通过 ?token= 传参
# 如果放在主 router 上，router 级别的 get_current_user 会先拦截请求
files_router = APIRouter(
    prefix="/sc_ckxs/files",
    tags=["sc_ckxs_files"],
)


# ──────────────────────────────── 查询 ────────────────────────────────

@router.get("/", response_model=ScCkxsPageResponse, response_model_by_alias=False)
def read_list(
    keyword: str | None = Query(default=None, description="关键词(工单号/关键人姓名/手机号)"),
    submitter_phone: str | None = Query(default=None, description="提交人手机号精确过滤"),
    work_order_status: str | None = Query(default=None, description="工单状态精确过滤"),
    page_num: int = Query(default=1, ge=1, description="页码"),
    page_size: int = Query(default=20, ge=1, le=100, description="每页条数"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_sc_ckxs(
        db,
        page_num=page_num,
        page_size=page_size,
        keyword=keyword,
        submitter_phone=submitter_phone,
        work_order_status=work_order_status,
    )


@router.get("/{row_id}", response_model=ScCkxsSchema, response_model_by_alias=False)
def read_item(
    row_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """根据ID获取单条记录"""
    _ = current_user
    row = get_sc_ckxs(db, row_id)
    if row is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    return row


# ──────────────────────────────── 新增 / 修改 / 删除 ────────────────────────────────

@router.post("/")
def create_item(
    data: ScCkxsCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """创建宽带信息登记记录

    提交人姓名和手机号由后端根据当前登录用户自动填充,
    优先使用真实姓名(real_name),其次昵称(nickname),最后用户名(username)

    提交后立即返回，OCR 查重和审核由后台 auto_audit 异步处理。
    """
    # 自动填充提交人信息:与 jk_sjxs 一致,后端根据鉴权用户写入冗余快照
    # 优先真实姓名,排除系统默认值"用户"(与 jk_sjxs 保持一致)
    submitter_name = current_user.real_name or current_user.nickname or ""
    if not submitter_name and current_user.phone and current_user.phone != "用户":
        submitter_name = current_user.phone
    submitter_phone = current_user.phone or ""
    data.submitter_name = submitter_name
    data.submitter_phone = submitter_phone
    # 根据提交人手机号自动回填归属区县分公司（前端未显式传入时）
    if submitter_phone and not data.branch_name:
        data.branch_name = _resolve_branch_name(submitter_phone)

    # 提交前图片查重（比对全部图片字段，纯哈希，毫秒级；不跑 OCR）
    dup_msgs = check_image_dup_before_create(
        db, data.app_imgs_path, getattr(data, "inquiry_comparison_path", None)
    )
    if dup_msgs:
        raise HTTPException(status_code=409, detail=dup_msgs[0])

    try:
        row = create_sc_ckxs(db, data)
        return {
            "id": row.id,
            "work_order_status": row.work_order_status,
            "message": "提交成功，处理中",
        }
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"创建失败: {str(e)}")


@router.put("/{row_id}", response_model=ScCkxsSchema, response_model_by_alias=False)
def update_item(
    row_id: int,
    data: ScCkxsUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """更新宽带信息登记记录(支持部分字段)

    安全：仅允许记录提交人本人修改，验证 submitter_phone == current_user.phone
    """
    # 服务端鉴权：校验记录归属（禁止修改他人记录）
    existing = get_sc_ckxs(db, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    if existing.submitter_phone and existing.submitter_phone != (current_user.phone or ""):
        raise HTTPException(status_code=403, detail="无权修改他人记录")

    # submitter_phone 变更时（或原先为空）重新反查 branch_name，未显式传入则不覆盖
    if data.submitter_phone and not data.branch_name:
        data.branch_name = _resolve_branch_name(data.submitter_phone)

    # 防止外部 URL 写入
    for field_name in ("video_path", "image_paths"):
        val = getattr(data, field_name, None)
        if val and isinstance(val, str) and _is_external_url(val):
            raise HTTPException(status_code=400, detail=f"禁止写入外部 URL: {field_name}")

    try:
        row = update_sc_ckxs(db, row_id, data)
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
    """删除宽带信息登记记录

    安全：仅允许记录提交人本人删除
    """
    # 服务端鉴权：校验记录归属（禁止删除他人记录）
    existing = get_sc_ckxs(db, row_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    if existing.submitter_phone and existing.submitter_phone != (current_user.phone or ""):
        raise HTTPException(status_code=403, detail="无权删除他人记录")

    try:
        ok = delete_sc_ckxs(db, row_id)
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
    """重新提交被拒绝的宽带信息登记工单（小程序端"重新提交"）

    同一数据库事务内完成：还原关联 WiFi 点位（任务进行中）→ 删除拒绝工单，
    事务提交后清理物理文件与 Dash WiFi 列表缓存。
    仅限工单提交人本人操作，且工单状态必须为"已拒绝/已驳回"。

    成功响应:
    {
        "code": 200,
        "message": "工单已重新开放",
        "data": {"wifi_data_id": 23282, "task_status": "任务进行中", "deleted_record_id": 123}
    }
    """
    try:
        data = resubmit_sc_ckxs(db, row_id, current_user.phone or "")
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"重新提交失败: {str(e)}")
    return {
        "code": 200,
        "message": "工单已重新开放",
        "data": data,
    }


# ──────────────────────────────── 文件上传 ────────────────────────────────

@router.post("/upload/app_imgs")
async def upload_app_imgs_api(
    file: UploadFile = File(..., description="APP图片文件(仅图片，最大5MB)"),
    _user: User = Depends(get_current_user),
):
    """
    上传 APP 图片 - 仅允许图片格式，最大 5MB
    返回: {"url": "/sc_ckxs/files/app_imgs/xxx.jpg"}(鉴权下载路径)
    """
    url = await upload_app_imgs(file)
    return {"url": url}


@router.post("/upload/inquiry_comparison")
async def upload_inquiry_comparison_api(
    file: UploadFile = File(..., description="问查算比单文件(图片jpg/jpeg/png/webp或文档pdf/doc/docx/xls/xlsx等，最大20MB)"),
    _user: User = Depends(get_current_user),
):
    """
    上传问查算比单 - 支持图片(jpg/jpeg/png/webp)和各类文档格式，最大 20MB
    返回: {"url": "/sc_ckxs/files/wcsb_imgs/xxx.pdf"}(鉴权下载路径，图片返回正确的 image/* Content-Type)
    """
    url = await upload_inquiry_comparison(file)
    return {"url": url}


# ──────────────────────────────── 自动审核 ────────────────────────────────

@router.post("/auto-audit")
def auto_audit(
    pass_score: float = Query(default=60.0, ge=0, le=100, description="账单评分合格线（仅供诊断留痕，不作判定依据）"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """扫描「待处理」的登记记录，对其中一条的现场照片运行 OCR 一致性审核并回填工单状态

    审核口径：核对表单填写的 contact_name / contact_phone 是否出现在图片中
    （支持打码降级：姓名取姓、手机号取前 3 位 + 后 4 位）。

    评分与状态:
    - 姓名命中 + 手机号命中 -> 100 分 -> work_order_status = '已蓄水'
    - 仅手机号命中         ->  70 分 -> work_order_status = '已蓄水'
    - 仅姓名命中           ->   0 分 -> work_order_status = '待管理员审批'（需人工核对）
    - 两者均未命中         ->   0 分 -> work_order_status = '已拒绝'，并回填 return_reason
    - 号码查重命中         -> work_order_status = '重复拒绝'（不入 ocrdata/ocrcheck）
    - 图片缺失 / OCR 异常  -> 连续失败 3 次后转 '待管理员审批'，避免阻塞审核队列

    注意：
    - 每轮仅处理 1 条（按 id 升序取第一条「待处理」），由后台线程每 30 秒自动执行；
      积压 N 条约需 N × 30 秒。
    - '已拒绝' 工单不会自动删除，需提交人在小程序端「重新提交」时才会被删除
      （见 POST /sc_ckxs/{row_id}/resubmit）。
    - pass_score 仅供诊断留痕，不参与判定。

    返回该条记录的处理详情。
    """
    _ = current_user
    return auto_audit_pending_ckxs(db, pass_score=pass_score)


# ──────────────────────────────── 文件下载（鉴权） ────────────────────────────────

# 显式 Content-Type 映射
# WHY: 系统 mimetypes 库无法识别 webp/docx/xlsx 等扩展名（返回 application/octet-stream），
#      小程序 <image> 预览依赖正确的 image/* Content-Type，浏览器/iframe 打开文档也需要
#      正确的 MIME，因此按扩展名显式映射。
_MEDIA_TYPES_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".odt": "application/vnd.oasis.opendocument.text",
    ".ods": "application/vnd.oasis.opendocument.spreadsheet",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".avi": "video/x-msvideo",
    ".mkv": "video/x-matroska",
    ".webm": "video/webm",
    ".wmv": "video/x-ms-wmv",
    ".flv": "video/x-flv",
}


def _resolve_media_type(file_path: str) -> str:
    """按扩展名确定响应 Content-Type：优先显式映射，回退 mimetypes 猜测"""
    ext = os.path.splitext(file_path)[1].lower()
    if ext in _MEDIA_TYPES_BY_EXT:
        return _MEDIA_TYPES_BY_EXT[ext]
    return mimetypes.guess_type(file_path)[0] or "application/octet-stream"


def _safe_filename(filename: str) -> str:
    """防止路径穿越攻击:只取文件名部分,拒绝含 / 或 .. 的非法请求"""
    filename = os.path.basename(filename)
    if not filename or filename in (".", ".."):
        raise HTTPException(status_code=400, detail="非法文件名")
    return filename


def _get_file_with_cache(file_path: str, max_age_seconds: int = 3600) -> FileResponse:
    """返回带强缓存头的文件响应，减少公网带宽浪费。

    max_age_seconds: 浏览器缓存时长，默认 1 小时。
    视频/图片文件通常不会频繁变更，设置较长的缓存时间。

    Content-Type 按扩展名显式映射：图片返回 image/* 供小程序预览，
    文档返回对应的 MIME 供浏览器/iframe 打开。
    """
    if not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="文件不存在")
    resp = FileResponse(file_path, media_type=_resolve_media_type(file_path))
    # 强缓存：浏览器在此期间不会发起任何请求，直接使用本地缓存
    resp.headers["Cache-Control"] = f"public, max-age={max_age_seconds}, immutable"
    # 提供 ETag 支持条件请求（304 Not Modified）
    import hashlib
    stat = os.stat(file_path)
    etag = hashlib.md5(f"{stat.st_mtime}_{stat.st_size}".encode()).hexdigest()
    resp.headers["ETag"] = f'"{etag}"'
    return resp


@files_router.get("/app_imgs/{filename}")
def download_app_imgs(
    filename: str,
    request: Request,
    token: str | None = Query(default=None, description="认证 token（<img> 标签无法传 Header，改用 query param）"),
    db: Session = Depends(get_db),
):
    """
    下载 APP 图片文件。

    鉴权方式（二选一，优先 Header）：
    1. Authorization: Bearer <token> （API 调用）
    2. ?token=<token> （<img> 标签，无法自定义请求头）

    缓存策略：强缓存 1 小时 + ETag，减少公网带宽浪费。
    传输加密：浏览器通过 HTTPS 访问 Nginx，TLS 加密传输。
    """
    from ...services.auth_service import parse_bearer_token
    from ...core.security import verify_token_multi

    # 优先从 Header 鉴权；<video>/<img> 标签走 query token
    # verify_token_multi 同时信任 Functions_web 和 Dash 的 JWT 密钥
    auth_header = request.headers.get("Authorization") or request.headers.get("authorization")
    if auth_header:
        # 走标准 Header 鉴权
        bt = parse_bearer_token(auth_header)
        if not bt:
            raise HTTPException(status_code=401, detail="Not authenticated")
        try:
            payload = verify_token_multi(bt)
        except HTTPException:
            raise HTTPException(status_code=401, detail="Invalid token")
    elif token:
        # <video>/<img> 标签通过 ?token= 传参，绕过 Header 限制
        try:
            payload = verify_token_multi(token)
        except HTTPException:
            raise HTTPException(status_code=401, detail="Invalid token")
    else:
        raise HTTPException(status_code=401, detail="Not authenticated")

    # 确认 token 中包含有效的用户标识（sub=小程序, user_id=Dash 管理端）
    user_id = payload.get("sub") or payload.get("user_id") if payload else None
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token payload")

    safe_name = _safe_filename(filename)
    file_path = os.path.join(APP_IMGS_DIR, safe_name)
    return _get_file_with_cache(file_path)


@files_router.get("/wcsb_imgs/{filename}")
def download_inquiry_comparison(
    filename: str,
    request: Request,
    token: str | None = Query(default=None, description="认证 token（<img> 标签无法传 Header，改用 query param）"),
    db: Session = Depends(get_db),
):
    """
    下载问查算比单文件。

    鉴权方式（二选一，优先 Header）：
    1. Authorization: Bearer <token> （API 调用）
    2. ?token=<token> （<img> 标签，无法自定义请求头）

    缓存策略：强缓存 1 小时 + ETag。
    传输加密：浏览器通过 HTTPS 访问 Nginx，TLS 加密传输。
    """
    from ...services.auth_service import parse_bearer_token
    from ...core.security import verify_token_multi

    auth_header = request.headers.get("Authorization") or request.headers.get("authorization")
    if auth_header:
        bt = parse_bearer_token(auth_header)
        if not bt:
            raise HTTPException(status_code=401, detail="Not authenticated")
        try:
            payload = verify_token_multi(bt)
        except HTTPException:
            raise HTTPException(status_code=401, detail="Invalid token")
    elif token:
        try:
            payload = verify_token_multi(token)
        except HTTPException:
            raise HTTPException(status_code=401, detail="Invalid token")
    else:
        raise HTTPException(status_code=401, detail="Not authenticated")

    user_id = payload.get("sub") or payload.get("user_id") if payload else None
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token payload")

    safe_name = _safe_filename(filename)
    file_path = os.path.join(WCSB_IMGS_DIR, safe_name)
    return _get_file_with_cache(file_path)
