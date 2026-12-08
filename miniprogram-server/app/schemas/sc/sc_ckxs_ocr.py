"""
话费账单 OCR 识别结果 Schema

OcrViewResponse  一次 OCR 完整结果（视图字段）
OcrSaveRequest   提交 OCR 结果的请求体
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict


# ── 查重明细 ──

class OcrcheckCreate(BaseModel):
    """创建查重明细"""
    identifier_type: int   # 1=手机号, 2=宽带账号
    identifier_value: str


class OcrcheckResponse(BaseModel):
    """查重明细响应"""
    id: int
    ocr_result_id: int
    page_title: str
    identifier_type: int
    identifier_value: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ── 提交 OCR 结果 ──

class OcrSaveRequest(BaseModel):
    """一次 OCR 识别的完整提交"""
    page_title: str = "话费账单"
    current_login_number: str
    mobile_numbers: list[str] = []
    broadband_accounts: list[str] = []


class OcrDuplicateInfo(BaseModel):
    """查重冲突信息"""
    identifier_type: int
    identifier_value: str
    existing_ocr_result_id: int


class OcrSaveConflict(BaseModel):
    """保存失败 — 存在重复号码"""
    detail: str = "存在已录入的号码，请勿重复提交"
    duplicates: list[OcrDuplicateInfo] = []


# ── 视图查询结果（一次 OCR 一行） ──

class OcrViewResponse(BaseModel):
    """OCR 结果完整视图（对应 sc_ckxs_ocrview）"""
    id: int
    page_title: str
    current_login_number: str
    mobile_numbers: Optional[str] = None       # 逗号分隔的手机号
    broadband_accounts: Optional[str] = None   # 逗号分隔的宽带账号
    identifier_count: int = 0
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OcrPageResponse(BaseModel):
    """分页响应"""
    rows: list[OcrViewResponse]
    total: int
    page_num: int
    page_size: int
