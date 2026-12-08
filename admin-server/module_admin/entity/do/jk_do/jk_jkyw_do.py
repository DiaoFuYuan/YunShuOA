from sqlalchemy import Column, DECIMAL, Integer, String

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class JkJkyw(Base):
    """
    集团业务表
    """

    __tablename__ = 'jk_jkyw'

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment='主键ID')
    user_district = Column(String(100), nullable=True, comment='客户经理所属区县')
    user_phonenumber = Column(String(20), nullable=True, comment='客户经理号码')
    user_code = Column(String(20), nullable=True, comment='客户经理工号')
    user_name = Column(String(20), nullable=True, comment='客户经理名称')
    group_code = Column(String(20), nullable=True, comment='集团编码')
    group_name = Column(String(100), nullable=True, comment='集团名称')
    group_level = Column(String(10), nullable=True, comment='集团等级')

    g_zhuanxian = Column(DECIMAL(20, 2), nullable=True, comment='集团专线')
    zhuanxian_weishi = Column(DECIMAL(20, 2), nullable=True, comment='专线卫士')
    yidong_yun = Column(DECIMAL(20, 2), nullable=True, comment='移动云')
    dashuju_chanpin = Column(DECIMAL(20, 2), nullable=True, comment='大数据产品')
    yun_mas = Column(DECIMAL(20, 2), nullable=True, comment='云MAS')
    wulianwang_pb = Column(DECIMAL(20, 2), nullable=True, comment='物联网(pb)')
    qianliyan = Column(DECIMAL(20, 2), nullable=True, comment='千里眼')
    idc = Column(DECIMAL(20, 2), nullable=True, comment='IDC')
    g_5g_duomeiti = Column(DECIMAL(20, 2), nullable=True, comment='5G多媒体消息（标准版）')
    g_5g_zhuanwang = Column(DECIMAL(20, 2), nullable=True, comment='5G专网')
    cmiot = Column(DECIMAL(20, 2), nullable=True, comment='CMIOT')
    e_qi_zhuanwang = Column(DECIMAL(20, 2), nullable=True, comment='e企组网')
    ict_5g = Column(DECIMAL(20, 2), nullable=True, comment='ICT-5G')
    ict_other = Column(DECIMAL(20, 2), nullable=True, comment='ICT-其他')
    ict_yun = Column(DECIMAL(20, 2), nullable=True, comment='ICT-云')
    idc_top55 = Column(DECIMAL(20, 2), nullable=True, comment='IDCTOP55')
    its = Column(DECIMAL(20, 2), nullable=True, comment='ITS')
    mas_other = Column(DECIMAL(20, 2), nullable=True, comment='MAS类其他')
    volte_baomi = Column(DECIMAL(20, 2), nullable=True, comment='Volte保密通信业务')
    v_net = Column(DECIMAL(20, 2), nullable=True, comment='V网')
    duanhao_duancai = Column(DECIMAL(20, 2), nullable=True, comment='短号短彩信')
    hangye_zhongduan = Column(DECIMAL(20, 2), nullable=True, comment='行业终端')
    he_duijiang = Column(DECIMAL(20, 2), nullable=True, comment='和对讲')
    he_jiaoyu = Column(DECIMAL(20, 2), nullable=True, comment='和教育(含家教产品)')
    jituan_yinpin = Column(DECIMAL(20, 2), nullable=True, comment='集团音频彩铃')
    lei_hangye_yy = Column(DECIMAL(20, 2), nullable=True, comment='类行业行业应用')
    liangzi_tongxin = Column(DECIMAL(20, 2), nullable=True, comment='量子通信')
    liuliang_tongfu = Column(DECIMAL(20, 2), nullable=True, comment='流量统付')
    qiye_shipin = Column(DECIMAL(20, 2), nullable=True, comment='企业视频彩铃')
    qingchun_ka = Column(DECIMAL(20, 2), nullable=True, comment='青春卡')
    wangluo_jiasu = Column(DECIMAL(20, 2), nullable=True, comment='网络加速权益产品')
    xinchuang_yun = Column(DECIMAL(20, 2), nullable=True, comment='信创云')
    yidong_crm = Column(DECIMAL(20, 2), nullable=True, comment='移动CRM')
    yidong_bangong = Column(DECIMAL(20, 2), nullable=True, comment='移动办公')
    yun_bangong = Column(DECIMAL(20, 2), nullable=True, comment='云办公')
    yun_qixin = Column(DECIMAL(20, 2), nullable=True, comment='云企信')
    yun_shixun = Column(DECIMAL(20, 2), nullable=True, comment='云视讯')
    zhihui_aijia = Column(DECIMAL(20, 2), nullable=True, comment='智慧爱家')
    zhihui_shangwu = Column(DECIMAL(20, 2), nullable=True, comment='智慧商务')
    total = Column(DECIMAL(20, 2), nullable=True, comment='总计')


bind_table_schema(JkJkyw, BUSINESS_DB_SCHEMA)
