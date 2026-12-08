"""
弃降管理登记表（sc_qjgl）SQLAlchemy 模型
对应 biz_CoreData 数据库，与 Functions_web 的 ScQjgl 模型保持一致
"""
from sqlalchemy import BigInteger, Column, DateTime, Double, Integer, String, Text, text

from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, bind_table_schema


class ScQjgl(Base):
    __tablename__ = "sc_qjgl"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    # ── 工单基础信息 ──
    work_order_no = Column(String(100), nullable=True, unique=True, comment="工单号")
    local_number = Column(String(20), nullable=True, comment="本网号码")
    submitter_name = Column(String(100), nullable=True, comment="提交人姓名")
    submitter_phone = Column(String(20), nullable=True, comment="提交人联系方式")
    # ── 异网信息 ──
    remote_number = Column(String(20), nullable=True, comment="异网号码")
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
    video_path = Column(String(500), nullable=True, comment="上传视频路径（相对URL）")
    image_paths = Column(Text, nullable=True, comment="上传现场其它照片路径（JSON数组URL列表）")
    # ── 补充信息 ──
    supplementary_info = Column(Text, nullable=True, comment="补充信息")
    new_customer_intent = Column(String(500), nullable=True, comment="新增客户意向")
    # ── 打标资源（选填，小程序报备表单三科目联动提交） ──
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
        server_onupdate=text("CURRENT_TIMESTAMP"),
        comment="更新时间",
    )


bind_table_schema(ScQjgl, BUSINESS_DB_SCHEMA)
