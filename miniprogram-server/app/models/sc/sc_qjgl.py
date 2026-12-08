"""
弃降管理（sc_qjgl）数据模型
记录本网号码、异网号码、客户身份信息、现场影像资料、工单状态等弃降业务数据
"""
from sqlalchemy import BigInteger, Column, DateTime, Double, Integer, String, Text, func, text

from ...core.database import BizBase as Base


class ScQjgl(Base):
    """弃降管理登记表"""
    __tablename__ = "sc_qjgl"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    # ── 工单基础信息 ──
    work_order_no = Column(String(100), nullable=True, unique=True, comment="工单号")
    local_number = Column(String(50), nullable=True, comment="本网号码(11位号码,或'本网号码/异网号码'双号码格式)")
    submitter_name = Column(String(100), nullable=True, comment="提交人姓名")
    submitter_phone = Column(String(20), nullable=True, comment="提交人联系方式")
    # ── 异网信息 ──
    remote_number = Column(String(50), nullable=True, comment="异网号码(11位号码,或'本网号码/异网号码'双号码格式)")
    remote_attribution = Column(String(100), nullable=True, comment="异网归属（异网运营商/区域）")
    # ── 办理与客户信息 ──
    handling_entity = Column(String(100), nullable=True, comment="办理主体")
    customer_name = Column(String(100), nullable=True, comment="客户姓名")
    id_number = Column(String(18), nullable=True, comment="身份证号")
    address = Column(String(255), nullable=True, comment="住址")
    gender = Column(String(10), nullable=True, comment="性别")
    ethnicity = Column(String(50), nullable=True, comment="民族")
    # ── 工单状态 ──
    work_order_status = Column(String(50), nullable=True, comment="工单状态")
    return_reason = Column(Text, nullable=True, comment="退回原因（工单被退回时的原因说明）")
    # 历史退回原因：JSON 数组字符串，元素形如
    #   {time, reason, reviewer, status, source}
    # WHY (2026-12-02): return_reason 只保存「最近一次」退回原因，
    #   重新提交会被清空、再次驳回会被覆盖，管理台无法回看历次驳回。
    return_reason_history = Column(
        Text,
        nullable=True,
        comment="历史退回原因（JSON数组：time/reason/reviewer/status/source）",
    )
    reviewer_name = Column(
        String(100), nullable=True, comment="审核人员（管理台审核为管理员姓名，自动审核为「系统审核」）"
    )
    # ── 现场影像资料 ──
    # 视频：存储在 /opt/yunshuoa/xcx_data/sc/qjgl/video/，DB 存相对 URL 路径
    video_path = Column(String(500), nullable=True, comment="上传视频路径（相对URL）")
    # 现场照片：存储在 /opt/yunshuoa/xcx_data/sc/qjgl/imgs/，DB 存 JSON 数组的URL列表
    image_paths = Column(Text, nullable=True, comment="上传现场其它照片路径（JSON数组URL列表）")
    # ── 补充信息 ──
    supplementary_info = Column(Text, nullable=True, comment="补充信息")
    new_customer_intent = Column(String(500), nullable=True, comment="新增客户意向")
    # ── 打标资源（选填，由前端三科目联动提交） ──
    resource_primary = Column(String(100), nullable=True, comment="打标资源-一级科目名称")
    resource_secondary = Column(String(200), nullable=True, comment="打标资源-二级科目名称")
    resource_tertiary = Column(String(50), nullable=True, comment="打标资源-目标库编号")
    # ── WiFi关联 ──
    wifi_data_id = Column(BigInteger, nullable=True, comment="关联sc_wifi_data表ID")
    branch_name = Column(String(100), nullable=True, comment="归属区县分公司")
    # ── WiFi冗余字段（根据wifi_data_id自动匹配） ──
    wifi_operator = Column(String(100), nullable=True, comment="WIFI运营商")
    longitude = Column(Double, nullable=True, comment="wifi设备经度")
    latitude = Column(Double, nullable=True, comment="wifi设备纬度")
    grid_id = Column(String(50), nullable=True, comment="所属自然村CH端质差分析")
    micro_grid_id = Column(String(50), nullable=True, comment="WIFI设备覆盖分析")
    village_id = Column(String(50), nullable=True, comment="归属自然村ID")
    # ── 时间戳 ──
    create_time = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    update_time = Column(
        DateTime,
        nullable=True,
        server_default=text("CURRENT_TIMESTAMP"),
        # WHY (2026-09-23): server_onupdate 只是客户端提示，**不会**生成 MySQL 的
        #   ON UPDATE CURRENT_TIMESTAMP（实测本表 EXTRA 为 DEFAULT_GENERATED）。
        #   改用 onupdate=func.now() 由 SQLAlchemy 写入；DB 侧另补 ON UPDATE
        #   （见 migrations/fix_business_tables_update_time_onupdate.sql）。
        onupdate=func.now(),
        comment="更新时间",
    )
