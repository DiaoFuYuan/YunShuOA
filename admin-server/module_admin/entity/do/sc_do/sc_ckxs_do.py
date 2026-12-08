"""
触客蓄水信息登记表（sc_ckxs）SQLAlchemy 模型
对应 biz_CoreData 数据库，与 Functions_web 的 ScCkxs 模型保持一致
"""
from sqlalchemy import BigInteger, Column, DateTime, DECIMAL, Double, Integer, String, Text, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScCkxs(Base):
    __tablename__ = "sc_ckxs"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    work_order_no = Column(String(100), nullable=True, unique=True, comment="工单号")
    contact_phone = Column(String(20), nullable=True, comment="关键人手机号")
    contact_name = Column(String(100), nullable=True, comment="关键人姓名")
    contact_address = Column(String(255), nullable=True, comment="关键人住址")
    unit_door_number = Column(String(255), nullable=True, comment="具体单元门牌号")
    number_attribution = Column(String(100), nullable=True, comment="号码归属")
    package_tier = Column(String(100), nullable=True, comment="套餐档次")
    actual_consumption = Column(DECIMAL(10, 2), nullable=True, comment="实际消费")
    broadband_member_count = Column(Integer, nullable=True, default=0, comment="宽带成员数")
    next_appointment_time = Column(DateTime, nullable=True, comment="预约下次办理时间")
    appointment_package_remark = Column(Text, nullable=True, comment="备注预约套餐")
    app_imgs_path = Column(String(500), nullable=True, comment="APP图片路径")
    inquiry_comparison_path = Column(String(500), nullable=True, comment="问查算比单路径")
    supplementary_info = Column(Text, nullable=True, comment="补充信息")
    new_customer_intent = Column(String(500), nullable=True, comment="新增客户意向")
    work_order_status = Column(String(50), nullable=True, comment="工单状态")
    return_reason = Column(Text, nullable=True, comment="退回原因（工单被退回时的原因说明）")
    reviewer_name = Column(
        String(100), nullable=True, comment="审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）"
    )
    submitter_name = Column(String(100), nullable=True, comment="提交人姓名")
    submitter_phone = Column(String(20), nullable=True, comment="提交人手机号")
    wifi_data_id = Column(BigInteger, nullable=True, comment="关联sc_wifi_data表ID")
    branch_name = Column(String(100), nullable=True, comment="归属区县分公司")
    # ── WiFi冗余字段（根据wifi_data_id自动匹配） ──
    wifi_operator = Column(String(100), nullable=True, comment="WIFI运营商")
    longitude = Column(Double, nullable=True, comment="wifi设备经度")
    latitude = Column(Double, nullable=True, comment="wifi设备纬度")
    grid_id = Column(String(50), nullable=True, comment="所属自然村CH端质差分析")
    micro_grid_id = Column(String(50), nullable=True, comment="WIFI设备覆盖分析")
    village_id = Column(String(50), nullable=True, comment="归属自然村ID")
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )


bind_table_schema(ScCkxs, BUSINESS_DB_SCHEMA)
