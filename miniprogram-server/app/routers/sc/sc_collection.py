"""
蓝军收集 / 取证收集 公共接口

覆盖《蓝军收集与取证收集-后端接口改造说明》第 5 节：
- POST   /sc_collection/files/upload
- GET    /sc_collection/files/{file_id}
- GET    /sc_collection/files/{file_id}/content   （鉴权或短期签名）
- DELETE /sc_collection/files/{file_id}
- GET    /sc_collection/admin/reports
- GET    /sc_collection/admin/reports/{module}/{report_id}
- POST   /sc_collection/admin/reports/{module}/{report_id}/review
- DELETE /sc_collection/admin/reports/{module}/{report_id}
"""
import os
from typing import Optional, Union

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from ...core.database import get_biz_db as get_db
from ...models.user import User
from ...schemas.sc.sc_collection import (
    AdminReportPage,
    AdminReviewResult,
    DeleteResult,
    FileMetaOut,
    FileUploadOut,
    ReviewRequest,
)
from ...schemas.sc.sc_ljsj import ScLjsjOut
from ...schemas.sc.sc_qzsj import ScQzsjOut
from ...services.auth_service import get_current_user, get_optional_current_user
from ...services.sc.sc_collection import sc_collection_service as common

router = APIRouter(
    prefix="/sc_collection",
    tags=["sc_collection"],
)

# 文件内容接口：无全局认证（<image>/<video> 无法携带 Authorization），
# 端点内部校验 Bearer Token 或短期签名参数。
files_router = APIRouter(
    prefix="/sc_collection/files",
    tags=["sc_collection_files"],
)


# ──────────────────────────────── 附件 ────────────────────────────────

@router.post("/files/upload", response_model=FileUploadOut)
async def upload_file(
    file: UploadFile = File(..., description="文件本体"),
    category: str = Form(..., description="intel / evidence"),
    name: Optional[str] = Form(default=None, description="展示文件名"),
    evidence_type: Optional[str] = Form(
        default=None, description="evidence 上传必填：propaganda/handling/violation"
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """上传附件并登记索引；按 category 推导对应应用权限。"""
    return await common.save_uploaded_file(
        db,
        current_user,
        file,
        category=category,
        name=name,
        evidence_type=evidence_type,
    )


@router.get("/files/{file_id}", response_model=FileMetaOut)
def read_file_meta(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """读取规范化元信息，并重新签发短期预览链接。"""
    row = common.get_authorized_file(db, current_user, file_id)
    return common.file_meta_payload(row)


@router.delete("/files/{file_id}", response_model=DeleteResult)
def delete_file(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """删除本人未绑定附件；已绑定附件返回 422。"""
    return common.delete_unbound_file(db, current_user, file_id)


@files_router.get("/{file_id}/content")
def read_file_content(
    file_id: str,
    request: Request,
    exp: Optional[str] = Query(default=None, description="签名到期时间戳"),
    sig: Optional[str] = Query(default=None, description="签名"),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_current_user),
):
    """文件内容访问：短期签名或有效登录用户（本人/管理员/记录归属人）。"""
    row = common.get_file_row(db, file_id)

    signed_ok = common.verify_file_signature(file_id, exp, sig)
    if not signed_ok:
        if current_user is None:
            raise common._http_error(401, "未登录或链接已过期", "NOT_AUTHENTICATED")
        if not common.can_read_file(db, current_user, row):
            raise common._http_error(404, "附件不存在", "FILE_NOT_FOUND")

    abs_path = common.file_abs_path(row)
    if not os.path.isfile(abs_path):
        raise common._http_error(404, "附件文件不存在", "FILE_NOT_FOUND")

    # WHY no-cache + ETag（2026-12-04）: 取证视频落盘后会被后台转码同名覆盖
    # （HEVC → H.264）。原来 max-age=300 会让浏览器 5 分钟内继续用旧的 HEVC
    # 字节，表现为「转完码前端仍黑屏 / 旋转黑屏」。改成条件请求后，文件未变
    # 返回 304，文件被覆盖则立即重新下载。
    stat = os.stat(abs_path)
    etag = '"%x-%x"' % (stat.st_mtime_ns, stat.st_size)
    if (
        not request.headers.get("range")
        and request.headers.get("if-none-match") == etag
    ):
        return Response(
            status_code=304,
            headers={"ETag": etag, "Cache-Control": "private, no-cache"},
        )
    return FileResponse(
        abs_path,
        media_type=row.mime_type or "application/octet-stream",
        headers={"Cache-Control": "private, no-cache", "ETag": etag},
    )


# ──────────────────────────────── 管理端 ────────────────────────────────

@router.get("/admin/reports", response_model=AdminReportPage)
def admin_list_reports(
    module: str = Query(..., description="ljsj / qzsj"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    keyword: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None, description="submitted/reviewed"),
    type: Optional[str] = Query(default=None, description="取证类型（仅 qzsj）"),
    start_at: Optional[str] = Query(default=None),
    end_at: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """管理列表：普通用户返回 403。"""
    return common.admin_list_reports(
        db,
        module=module,
        user=current_user,
        page=page,
        page_size=page_size,
        keyword=keyword,
        status=status,
        evidence_type=type,
        start_at=start_at,
        end_at=end_at,
    )


@router.get(
    "/admin/reports/{module}/{record_id}",
    response_model=Union[ScLjsjOut, ScQzsjOut],
)
def admin_get_report(
    module: str,
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """指定模块的管理详情。"""
    return common.admin_get_report(
        db, module=module, record_id=record_id, user=current_user
    )


@router.post(
    "/admin/reports/{module}/{record_id}/review",
    response_model=AdminReviewResult,
)
def admin_review_report(
    module: str,
    record_id: int,
    payload: Optional[ReviewRequest] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """审查记录：写入 reviewed_by/reviewed_at/review_remark，重复审查幂等。"""
    remark = payload.remark if payload else None
    return common.admin_review_report(
        db, module=module, record_id=record_id, user=current_user, remark=remark
    )


@router.delete(
    "/admin/reports/{module}/{record_id}",
    response_model=DeleteResult,
)
def admin_delete_report(
    module: str,
    record_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """软删除记录，同时回收其绑定附件（事务提交后删除磁盘文件）。"""
    return common.admin_delete_report(
        db, module=module, record_id=record_id, user=current_user
    )
