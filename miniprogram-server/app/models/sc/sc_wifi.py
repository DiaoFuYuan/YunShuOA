"""
WiFi 任务与采样数据模型（sc_wifi_tasklist / sc_wifi_data）
"""
from sqlalchemy import Column, BigInteger, DateTime, String, Text, Double, Date, text

from ...core.database import BizBase as Base


class ScWifiTasklist(Base):
    """WiFi任务列表表"""
    __tablename__ = "sc_wifi_tasklist"

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    created_at = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="更新时间")
    task_name = Column(String(50), nullable=False, comment="任务名称")
    point_count = Column(BigInteger, nullable=False, comment="点位数量")
    polygon_coords = Column(Text, nullable=False, comment="多边形坐标（JSON格式）")
    point_coords = Column(Text, nullable=False, comment="点位坐标（JSON格式）")
    assigned_user_name = Column(String(50), nullable=True, comment="指派人姓名")
    assigned_user_phone = Column(String(20), nullable=True, comment="指派人电话")
    assigned_user_account = Column(String(50), nullable=True, comment="指派人账号")
    created_by_name = Column(String(50), nullable=True, comment="创建人姓名")
    created_by_phone = Column(String(20), nullable=True, comment="创建人联系方式")
    service_center = Column(String(100), nullable=True, comment="服务中心")
    status = Column(String(20), nullable=False, server_default=text("'待处理'"), comment="任务状态")
    task_progress_detail = Column(Text, nullable=True, comment="任务进度详情（JSON格式，记录触客次数）")
    finished_at = Column(DateTime, nullable=True, comment="完成时间")


class ScWifiData(Base):
    """WiFi采样数据表"""
    __tablename__ = "sc_wifi_data"

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    created_at = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="更新时间")
    date = Column(Date, nullable=False, index=True, comment="日期")
    city = Column(String(100), nullable=False, index=True, comment="地市")
    district = Column(String(100), nullable=False, comment="区县")
    service_center = Column(String(100), nullable=False, comment="服务中心")
    market_grid = Column(String(100), nullable=True, comment="市场网格")
    wifi_mac = Column(String(200), nullable=False, index=True, comment="WiFi Mac")
    wifi_operator = Column(String(100), nullable=False, comment="WIFI运营商")
    longitude = Column(Double, nullable=True, comment="wifi设备经度")
    latitude = Column(Double, nullable=True, comment="wifi设备纬度")
    building_id = Column(String(50), nullable=True, comment="归属楼宇ID")
    property_id = Column(String(50), nullable=True, comment="归属物业点ID")
    village_id = Column(String(50), nullable=True, comment="归属自然村ID")
    grid_id = Column(String(50), nullable=True, comment="所属自然村CH端质差分析")
    micro_grid_id = Column(String(50), nullable=True, comment="WIFI设备覆盖分析")
    connected_devices = Column(BigInteger, nullable=True, comment="连接手机数")
    strongest_signal = Column(Double, nullable=True, comment="最强WIFI信号强度")
    total_samples = Column(BigInteger, nullable=True, comment="WIFI总采样点")
    poor_samples = Column(BigInteger, nullable=True, comment="WIFI质差采样点(-70)")
    poor_sample_ratio = Column(Double, nullable=True, comment="WIFI质差采样点占比(-70)")
    my_broadband_other_number = Column(BigInteger, nullable=True, comment="我宽异号数")
    other_broadband_my_number = Column(BigInteger, nullable=True, comment="异宽我号数")
    my_broadband_my_number = Column(BigInteger, nullable=True, comment="我宽我号数")
    other_broadband_other_number = Column(BigInteger, nullable=True, comment="异宽异号数")
    samples_8_13 = Column(BigInteger, nullable=True, comment="WIFI采样点数(8~13点)")
    samples_13_18 = Column(BigInteger, nullable=True, comment="WIFI采样点数(13~18点)")
    samples_18_23 = Column(BigInteger, nullable=True, comment="WIFI采样点数(18~23点)")
    samples_other = Column(BigInteger, nullable=True, comment="WIFI采样点数(其他时段)")
    sample_ratio_8_13 = Column(Double, nullable=True, comment="WIFI采样点占比(8~13点)")
    sample_ratio_13_18 = Column(Double, nullable=True, comment="WIFI采样点占比(13~18点)")
    sample_ratio_18_23 = Column(Double, nullable=True, comment="WIFI采样点占比(18~23点)")
    sample_ratio_other = Column(Double, nullable=True, comment="WIFI采样点占比(其他时段)")
    concentration_period = Column(String(20), nullable=True, comment="WIFI用户集中时段")
    concentration_days_8_13 = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(8~13点)")
    concentration_days_13_18 = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(13~18点)")
    concentration_days_18_23 = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(18~23点)")
    concentration_days_other = Column(BigInteger, nullable=True, comment="WIFI用户集中天数(其他时段)")
    task_status = Column(String(20), nullable=False, server_default=text("'待处理'"), comment="任务状态")
    finished_at = Column(DateTime, nullable=True, comment="完成时间")


class ScTaskProgressVisit(Base):
    """触客记录时间明细表（每次触客独立一条，重复同步保留首次时间）"""
    __tablename__ = "sc_task_progress_visit"

    id = Column(BigInteger, primary_key=True, index=True, autoincrement=True, comment="主键ID")
    task_id = Column(BigInteger, nullable=False, index=True, comment="任务ID（sc_wifi_tasklist.id）")
    point_id = Column(String(50), nullable=False, comment="点位ID（与任务进度JSON的键一致）")
    visit_count = Column(String(50), nullable=False, comment="触客次数（如：第一次）")
    visit_time = Column(DateTime, nullable=False, comment="本次触客记录创建时间（服务端生成）")
    created_at = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="创建时间")
    updated_at = Column(DateTime, nullable=True, server_default=text("CURRENT_TIMESTAMP"), comment="更新时间")
