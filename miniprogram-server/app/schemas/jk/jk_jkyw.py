from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict


class JkJkywQuery(BaseModel):
    keyword: Optional[str] = None
    user_district: Optional[str] = None
    user_phonenumber: Optional[str] = None
    user_code: Optional[str] = None
    user_name: Optional[str] = None
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    group_level: Optional[str] = None
    all_data: bool = False
    page_num: int = 1
    page_size: int = 20


class JkJkywBase(BaseModel):
    user_district: Optional[str] = None
    user_phonenumber: Optional[str] = None
    user_code: Optional[str] = None
    user_name: Optional[str] = None
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    group_level: Optional[str] = None

    g_zhuanxian: Optional[Decimal] = None
    zhuanxian_weishi: Optional[Decimal] = None
    yidong_yun: Optional[Decimal] = None
    dashuju_chanpin: Optional[Decimal] = None
    yun_mas: Optional[Decimal] = None
    wulianwang_pb: Optional[Decimal] = None
    qianliyan: Optional[Decimal] = None
    idc: Optional[Decimal] = None
    g_5g_duomeiti: Optional[Decimal] = None
    g_5g_zhuanwang: Optional[Decimal] = None
    cmiot: Optional[Decimal] = None
    e_qi_zhuanwang: Optional[Decimal] = None
    ict_5g: Optional[Decimal] = None
    ict_other: Optional[Decimal] = None
    ict_yun: Optional[Decimal] = None
    idc_top55: Optional[Decimal] = None
    its: Optional[Decimal] = None
    mas_other: Optional[Decimal] = None
    volte_baomi: Optional[Decimal] = None
    v_net: Optional[Decimal] = None
    duanhao_duancai: Optional[Decimal] = None
    hangye_zhongduan: Optional[Decimal] = None
    he_duijiang: Optional[Decimal] = None
    he_jiaoyu: Optional[Decimal] = None
    jituan_yinpin: Optional[Decimal] = None
    lei_hangye_yy: Optional[Decimal] = None
    liangzi_tongxin: Optional[Decimal] = None
    liuliang_tongfu: Optional[Decimal] = None
    qiye_shipin: Optional[Decimal] = None
    qingchun_ka: Optional[Decimal] = None
    wangluo_jiasu: Optional[Decimal] = None
    xinchuang_yun: Optional[Decimal] = None
    yidong_crm: Optional[Decimal] = None
    yidong_bangong: Optional[Decimal] = None
    yun_bangong: Optional[Decimal] = None
    yun_qixin: Optional[Decimal] = None
    yun_shixun: Optional[Decimal] = None
    zhihui_aijia: Optional[Decimal] = None
    zhihui_shangwu: Optional[Decimal] = None
    total: Optional[Decimal] = None


class JkJkyw(JkJkywBase):
    id: int

    model_config = ConfigDict(from_attributes=True)


class JkJkywPageResponse(BaseModel):
    rows: list[JkJkyw]
    total: int
    page_num: int
    page_size: int


class JkJkywSummaryItem(BaseModel):
    user_district: str
    record_count: int
    total_amount: Decimal


class JkJkywCompanySummaryItem(BaseModel):
    group_code: Optional[str] = None
    group_name: Optional[str] = None
    user_district: Optional[str] = None
    record_count: int
    total_amount: Decimal
