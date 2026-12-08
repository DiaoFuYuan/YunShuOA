from sqlalchemy import BigInteger, Column, DateTime, DECIMAL, Double, Integer, String, Text, func, text

from ...core.database import BizBase as Base


class ScCkxs(Base):
    """宽带信息登记表 - 记录关键人信息、套餐、宽带成员数、预约办理等宽带业务数据"""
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
    # WHY (2026-09-23): 把现场照片的内容指纹直接存在工单行上，用于「提交新工单时
    #   立即比对图片是否重复提交」，无需等 OCR（毫秒级）。
    #   注意：本列随工单删除而消失（用户重新提交会删工单），因此查重时必须同时查
    #   持久层 sc_ckxs_ocrcheck（identifier_type=3），否则删单后同一张图又能再传。
    app_imgs_hash = Column(
        String(64),
        nullable=True,
        index=True,
        comment="现场照片指纹(SHA-256)，用于图片重复提交检测",
    )
    inquiry_comparison_path = Column(String(500), nullable=True, comment="问查算比单路径")
    # 问查算比单的指纹，与 app_imgs_hash 一同参与「重复提交检测」（任一命中即重复）
    inquiry_comparison_hash = Column(
        String(64),
        nullable=True,
        index=True,
        comment="问查算比单指纹(SHA-256)，用于图片重复提交检测",
    )
    supplementary_info = Column(Text, nullable=True, comment="补充信息")
    new_customer_intent = Column(String(500), nullable=True, comment="新增客户意向")
    work_order_status = Column(String(50), nullable=True, comment="工单状态")
    return_reason = Column(Text, nullable=True, comment="退回原因（工单被退回时的原因说明）")
    reviewer_name = Column(
        String(100), nullable=True, comment="审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）"
    )
    submitter_name = Column(String(100), nullable=True, comment="提交人姓名")
    submitter_phone = Column(String(20), nullable=True, comment="提交人手机号")
    branch_name = Column(String(100), nullable=True, comment="归属区县分公司")
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    # WHY (2026-09-23): 原先仅有 server_onupdate=text("CURRENT_TIMESTAMP")。
    #   SQLAlchemy 的 server_onupdate 只是客户端提示，**不会**生成 MySQL 的
    #   ON UPDATE CURRENT_TIMESTAMP 子句 —— 实测 sc_ckxs.update_time 的 EXTRA 为
    #   DEFAULT_GENERATED（无 on update），而 sc_xcbj 才有。
    #   后果：update_time 永远等于创建时间，OCR 审核回填 work_order_status 也不更新，
    #   按时间排序/筛选全部失真。
    # 修复：ORM 侧用 onupdate=func.now() 显式写入；DB 侧另补 ON UPDATE
    #   CURRENT_TIMESTAMP（见 migrations/fix_ckxs_update_time_onupdate.sql），
    #   以覆盖 Dash 管理台等其他服务的原生 SQL 写入。
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        onupdate=func.now(),
        comment="更新时间",
    )
    wifi_data_id = Column(BigInteger, nullable=True, comment="关联sc_wifi_data表ID")
    # ── WiFi冗余字段（根据wifi_data_id自动匹配） ──
    wifi_operator = Column(String(100), nullable=True, comment="WIFI运营商")
    longitude = Column(Double, nullable=True, comment="wifi设备经度")
    latitude = Column(Double, nullable=True, comment="wifi设备纬度")
    grid_id = Column(String(50), nullable=True, comment="所属自然村CH端质差分析")
    micro_grid_id = Column(String(50), nullable=True, comment="WIFI设备覆盖分析")
    village_id = Column(String(50), nullable=True, comment="归属自然村ID")

    @property
    def error_msg(self) -> str | None:
        """根据工单状态返回对应的前端提示信息"""
        _messages = {
            "重复拒绝": "该图片或号码已提交过，请勿重复提交，请上传新的账单截图",
            "已拒绝": "审核未通过，请重新上传",
        }
        return _messages.get(self.work_order_status or "")
