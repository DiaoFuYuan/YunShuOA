from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class JkJkywModel(BaseModel):
    """
    集团业务表对应模型
    """

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = Field(default=None, description='主键ID')
    user_district: Optional[str] = Field(default=None, description='客户经理所属区县')
    user_phonenumber: Optional[str] = Field(default=None, description='客户经理号码')
    user_code: Optional[str] = Field(default=None, description='客户经理工号')
    user_name: Optional[str] = Field(default=None, description='客户经理名称')
    group_code: Optional[str] = Field(default=None, description='集团编码')
    group_name: Optional[str] = Field(default=None, description='集团名称')
    group_level: Optional[str] = Field(default=None, description='集团等级')

    g_zhuanxian: Optional[Decimal] = Field(default=None, description='集团专线')
    zhuanxian_weishi: Optional[Decimal] = Field(default=None, description='专线卫士')
    yidong_yun: Optional[Decimal] = Field(default=None, description='移动云')
    dashuju_chanpin: Optional[Decimal] = Field(default=None, description='大数据产品')
    yun_mas: Optional[Decimal] = Field(default=None, description='云MAS')
    wulianwang_pb: Optional[Decimal] = Field(default=None, description='物联网(pb)')
    qianliyan: Optional[Decimal] = Field(default=None, description='千里眼')
    idc: Optional[Decimal] = Field(default=None, description='IDC')
    g_5g_duomeiti: Optional[Decimal] = Field(default=None, description='5G多媒体消息（标准版）')
    g_5g_zhuanwang: Optional[Decimal] = Field(default=None, description='5G专网')
    cmiot: Optional[Decimal] = Field(default=None, description='CMIOT')
    e_qi_zhuanwang: Optional[Decimal] = Field(default=None, description='e企组网')
    ict_5g: Optional[Decimal] = Field(default=None, description='ICT-5G')
    ict_other: Optional[Decimal] = Field(default=None, description='ICT-其他')
    ict_yun: Optional[Decimal] = Field(default=None, description='ICT-云')
    idc_top55: Optional[Decimal] = Field(default=None, description='IDCTOP55')
    its: Optional[Decimal] = Field(default=None, description='ITS')
    mas_other: Optional[Decimal] = Field(default=None, description='MAS类其他')
    volte_baomi: Optional[Decimal] = Field(default=None, description='Volte保密通信业务')
    v_net: Optional[Decimal] = Field(default=None, description='V网')
    duanhao_duancai: Optional[Decimal] = Field(default=None, description='短号短彩信')
    hangye_zhongduan: Optional[Decimal] = Field(default=None, description='行业终端')
    he_duijiang: Optional[Decimal] = Field(default=None, description='和对讲')
    he_jiaoyu: Optional[Decimal] = Field(default=None, description='和教育(含家教产品)')
    jituan_yinpin: Optional[Decimal] = Field(default=None, description='集团音频彩铃')
    lei_hangye_yy: Optional[Decimal] = Field(default=None, description='类行业行业应用')
    liangzi_tongxin: Optional[Decimal] = Field(default=None, description='量子通信')
    liuliang_tongfu: Optional[Decimal] = Field(default=None, description='流量统付')
    qiye_shipin: Optional[Decimal] = Field(default=None, description='企业视频彩铃')
    qingchun_ka: Optional[Decimal] = Field(default=None, description='青春卡')
    wangluo_jiasu: Optional[Decimal] = Field(default=None, description='网络加速权益产品')
    xinchuang_yun: Optional[Decimal] = Field(default=None, description='信创云')
    yidong_crm: Optional[Decimal] = Field(default=None, description='移动CRM')
    yidong_bangong: Optional[Decimal] = Field(default=None, description='移动办公')
    yun_bangong: Optional[Decimal] = Field(default=None, description='云办公')
    yun_qixin: Optional[Decimal] = Field(default=None, description='云企信')
    yun_shixun: Optional[Decimal] = Field(default=None, description='云视讯')
    zhihui_aijia: Optional[Decimal] = Field(default=None, description='智慧爱家')
    zhihui_shangwu: Optional[Decimal] = Field(default=None, description='智慧商务')
    total: Optional[Decimal] = Field(default=None, description='总计')


class JkJkywPageQueryModel(BaseModel):
    """
    集团业务分页查询模型
    """

    page_num: int = Field(default=1, description='当前页码')
    page_size: int = Field(default=20, description='每页记录数')
    keyword: Optional[str] = Field(default=None, description='关键词（客户经理/集团/号码/区县）')
