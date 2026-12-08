from datetime import datetime
from sqlalchemy import BigInteger, Column, DateTime, Integer, String
from config.database import Base
from config.db_schema import BUSINESS_DB_SCHEMA, SHARED_DB_SCHEMA, bind_table_schema


class SysUser(Base):
    """
    用户信息表
    """

    __tablename__ = 'sys_user'

    user_id = Column(Integer, primary_key=True, autoincrement=True, comment='用户ID')
    dept_id = Column(Integer, default=None, comment='部门ID')
    user_name = Column(String(64), nullable=True, comment='用户账号（与手机号同步）')
    nick_name = Column(String(30), nullable=False, comment='用户昵称')
    user_type = Column(String(2), default='0', comment='系统身份（0系统用户）')
    email = Column(String(50), default='', comment='用户邮箱')
    phonenumber = Column(String(11), default='', comment='手机号码')
    sex = Column(String(1), default='0', comment='用户性别（0男 1女 2未知）')
    avatar = Column(String(100), default='', comment='头像地址')
    password = Column(String(100), default='', comment='密码')
    status = Column(String(1), default='0', comment='帐号状态（0正常 1停用）')
    del_flag = Column(String(1), default='0', comment='删除标志（0代表存在 2代表删除）')
    login_ip = Column(String(128), default='', comment='最后登录IP')
    login_date = Column(DateTime, comment='最后登录时间')
    create_by = Column(String(64), default='', comment='创建者')
    create_time = Column(DateTime, comment='创建时间', default=datetime.now())
    update_by = Column(String(64), default='', comment='更新者')
    update_time = Column(DateTime, comment='更新时间', default=datetime.now())
    remark = Column(String(500), default=None, comment='备注')

    # 扩展字段
    wechat_openid = Column(String(100), nullable=True, comment='微信OpenID')
    department = Column(String(100), nullable=True, comment='业务部门')
    post_type = Column(String(20), nullable=True, comment='职位类型')
    work_type = Column(String(2), default='0', comment='用工类型（0自有人员 1三方人员）')
    real_name = Column(String(50), nullable=True, comment='真实姓名')
    name_pinyin = Column(String(100), nullable=True, comment='姓名拼音')
    verify_code = Column(String(10), nullable=True, comment='短信验证码')
    lock_date = Column(DateTime, nullable=True, comment='自动锁定时间')
    work_order_no = Column(String(100), nullable=True, comment='人员工号')


class _AdminLoginUserMixin:
    user_id = Column(
        BigInteger, primary_key=True, autoincrement=True, comment='用户ID'
    )
    dept_id = Column(BigInteger, default=None, comment='部门ID')
    nick_name = Column(String(30), nullable=False, comment='用户昵称')
    user_type = Column(String(2), default='0', comment='系统身份（0系统用户）')
    email = Column(String(50), default='', comment='用户邮箱')
    phonenumber = Column(String(11), default='', comment='手机号码')
    sex = Column(String(1), default='0', comment='用户性别（0男 1女 2未知）')
    avatar = Column(String(100), default='', comment='头像地址')
    password = Column(String(100), default='', comment='密码')
    status = Column(String(1), default='0', comment='帐号状态（0正常 1停用）')
    del_flag = Column(String(1), default='0', comment='删除标志（0代表存在 2代表删除）')
    login_ip = Column(String(128), default='', comment='最后登录IP')
    login_date = Column(DateTime, comment='最后登录时间')
    create_by = Column(String(64), default='', comment='创建者')
    create_time = Column(DateTime, comment='创建时间', default=datetime.now())
    update_by = Column(String(64), default='', comment='更新者')
    update_time = Column(DateTime, comment='更新时间', default=datetime.now())
    remark = Column(String(500), default=None, comment='备注')


class AdminUserJk(Base, _AdminLoginUserMixin):
    """
    管理后台可登录用户表（集客管理台登录用户）
    """

    __tablename__ = 'sys_admin_user_jk'


class AdminUserSc(Base, _AdminLoginUserMixin):
    """
    管理后台可登录用户表（市场管理台登录用户）
    """

    __tablename__ = 'sys_admin_user_sc'


class SysUserRole(Base):
    """
    用户和角色关联表
    """

    __tablename__ = 'sys_user_role'

    user_id = Column(Integer, primary_key=True, nullable=False, comment='用户ID')
    role_id = Column(Integer, primary_key=True, nullable=False, comment='角色ID')


class SysUserPost(Base):
    """
    用户与岗位关联表
    """

    __tablename__ = 'sys_user_post'

    user_id = Column(Integer, primary_key=True, nullable=False, comment='用户ID')
    post_id = Column(Integer, primary_key=True, nullable=False, comment='岗位ID')

bind_table_schema(SysUser, SHARED_DB_SCHEMA)
bind_table_schema(AdminUserJk, SHARED_DB_SCHEMA)
bind_table_schema(AdminUserSc, SHARED_DB_SCHEMA)
bind_table_schema(SysUserRole, SHARED_DB_SCHEMA)
bind_table_schema(SysUserPost, SHARED_DB_SCHEMA)
