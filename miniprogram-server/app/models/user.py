from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, event
from sqlalchemy.ext.hybrid import hybrid_property

from ..core.database import SharedBase as Base


class User(Base):
    __tablename__ = "sys_user"

    id = Column("user_id", Integer, primary_key=True, index=True)
    dept_id = Column(Integer, nullable=True)
    # WHY 默认 '0'（2026-12-05 H1）：与 Dash 的 SysUser 默认值保持一致
    # （'0' = 系统用户）。该列**不是权限标记**，权限判定请用
    # app/core/user_roles.py 读取 sys_user_role + sys_admin_role.role_key。
    user_type = Column(String(2), default="0", nullable=True)

    # 用户账号列（与手机号同步）。管理端用户管理页编辑时以该列作为"用户账号"展示，
    # 若写入时不同步会导致编辑页面校验报"请填写用户账号和真实姓名"。
    user_name = Column(String(64), nullable=True, comment="用户账号（与手机号同步）")

    phone = Column("phonenumber", String(11), unique=True, index=True, nullable=True)

    @hybrid_property
    def username(self):
        """用户账号，始终与电话号码同步"""
        return self.phone

    wechat_openid = Column(String(100), unique=True, index=True, nullable=True)

    avatar_url = Column("avatar", String(100), nullable=True)
    nickname = Column("nick_name", String(30), nullable=True)
    password = Column(String(100), nullable=True)
    department = Column(String(100), nullable=True)
    real_name = Column(String(50), nullable=True)
    name_pinyin = Column(String(100), nullable=True)
    post_type = Column(String(20), nullable=True)
    sex = Column(String(1), default="0", nullable=True)
    email = Column(String(50), default="", nullable=True)
    status = Column(String(1), default="0", nullable=True)
    login_date = Column(DateTime, nullable=True)
    login_ip = Column(String(128), default="", nullable=True)
    del_flag = Column(String(1), default="0", nullable=False)

    create_by = Column(String(64), default="", nullable=True)
    created_at = Column(
        "create_time", DateTime, default=datetime.utcnow, nullable=False
    )
    update_by = Column(String(64), default="", nullable=True)
    updated_at = Column(
        "update_time",
        DateTime,
        default=datetime.utcnow,
        onupdate=datetime.utcnow,
        nullable=False,
    )

    verify_code = Column(String(10), nullable=True, comment="短信验证码")
    work_order_no = Column(String(100), nullable=True, comment="工单号")


@event.listens_for(User, "before_insert")
def _sync_user_name_before_insert(mapper, connection, target):
    """用户账号始终与手机号同步：新建用户（微信/短信登录注册、绑定手机号等）补齐 user_name。"""
    target.user_name = target.phone


@event.listens_for(User, "before_update")
def _sync_user_name_before_update(mapper, connection, target):
    """用户账号始终与手机号同步：手机号变更（如修改资料换绑手机号）时同步更新 user_name。"""
    if target.phone:
        target.user_name = target.phone
