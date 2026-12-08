from sqlalchemy import Column, DateTime, DECIMAL, Integer, String, Text, ForeignKey, text
from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class JkSjxsBusiness(Base):
    """
    商机异网业务明细子表
    """

    __tablename__ = 'jk_sjxs_business'

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment='主键ID')
    operator_id = Column(Integer, ForeignKey('jk_sjxs_operator.id', ondelete='CASCADE'), nullable=False, index=True, comment='运营商ID')
    business_type = Column(String(20), nullable=False, comment='业务类型: zhuanxian/kuandai/gongyouyun/wulianwang/idc/ftto/qianliyan/duancai')
    path = Column(Text, nullable=True, comment='办理路径')
    price = Column(DECIMAL(15, 2), nullable=True, comment='资费价格')
    expire = Column(String(20), nullable=True, comment='合约到期时间')
    create_time = Column(DateTime, nullable=True, server_default=text('CURRENT_TIMESTAMP'), comment='创建时间')
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text('CURRENT_TIMESTAMP'),
        server_onupdate=text('CURRENT_TIMESTAMP'),
        comment='更新时间',
    )

bind_table_schema(JkSjxsBusiness, BUSINESS_DB_SCHEMA)
