from sqlalchemy import Column, DateTime, Integer, String, Text, text
from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class JkWorkflow(Base):
    """
    工单流程信息表
    """

    __tablename__ = 'jk_workflow'

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment='主键ID')
    work_order_no = Column(String(100), nullable=False, unique=True, comment='工单号')
    business_type = Column(String(100), nullable=False, comment='业务类型')
    biz_id = Column(Integer, nullable=True, index=True, comment='业务记录ID')
    flow_instance_id = Column(Integer, nullable=True, index=True, comment='流程实例ID')
    submitter_info = Column(Text, nullable=True, comment='提交人信息')

    reviewer_1 = Column(String(100), nullable=True, comment='审核人1')
    review_status_1 = Column(String(20), nullable=True, comment='审核状态1')

    reviewer_2 = Column(String(100), nullable=True, comment='审核人2')
    review_status_2 = Column(String(20), nullable=True, comment='审核状态2')

    reviewer_3 = Column(String(100), nullable=True, comment='审核人3')
    review_status_3 = Column(String(20), nullable=True, comment='审核状态3')

    reviewer_4 = Column(String(100), nullable=True, comment='审核人4')
    review_status_4 = Column(String(20), nullable=True, comment='审核状态4')

    reviewer_5 = Column(String(100), nullable=True, comment='审核人5')
    review_status_5 = Column(String(20), nullable=True, comment='审核状态5')

    reviewer_6 = Column(String(100), nullable=True, comment='审核人6')
    review_status_6 = Column(String(20), nullable=True, comment='审核状态6')

    reviewer_7 = Column(String(100), nullable=True, comment='审核人7')
    review_status_7 = Column(String(20), nullable=True, comment='审核状态7')

    reviewer_8 = Column(String(100), nullable=True, comment='审核人8')
    review_status_8 = Column(String(20), nullable=True, comment='审核状态8')

    reviewer_9 = Column(String(100), nullable=True, comment='审核人9')
    review_status_9 = Column(String(20), nullable=True, comment='审核状态9')

    reviewer_10 = Column(String(100), nullable=True, comment='审核人10')
    review_status_10 = Column(String(20), nullable=True, comment='审核状态10')
    remark = Column(Text, nullable=True, comment='备注')

    create_time = Column(DateTime, nullable=True, server_default=text('CURRENT_TIMESTAMP'), comment='创建时间')
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text('CURRENT_TIMESTAMP'),
        server_onupdate=text('CURRENT_TIMESTAMP'),
        comment='更新时间',
    )


bind_table_schema(JkWorkflow, BUSINESS_DB_SCHEMA)