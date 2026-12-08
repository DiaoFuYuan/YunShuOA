"""
市场部管理员用户（sys_admin_user_sc）Pydantic 视图模型
"""
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class AdminUserScModel(BaseModel):
    """市场部管理员用户 Pydantic 模型（列表查询不返回 password）"""

    model_config = ConfigDict(from_attributes=True)

    user_id: Optional[int] = Field(default=None, description="用户ID")
    dept_id: Optional[int] = Field(default=None, description="部门ID")
    nick_name: Optional[str] = Field(default=None, description="用户昵称")
    user_type: Optional[str] = Field(default=None, description="系统身份（0系统用户）")
    email: Optional[str] = Field(default=None, description="用户邮箱")
    phonenumber: Optional[str] = Field(default=None, description="手机号码")
    sex: Optional[str] = Field(default=None, description="用户性别（0男 1女 2未知）")
    avatar: Optional[str] = Field(default=None, description="头像地址")
    status: Optional[str] = Field(default=None, description="帐号状态（0正常 1停用）")
    del_flag: Optional[str] = Field(default=None, description="删除标志（0存在 2删除）")
    login_ip: Optional[str] = Field(default=None, description="最后登录IP")
    login_date: Optional[datetime] = Field(default=None, description="最后登录时间")
    create_by: Optional[str] = Field(default=None, description="创建者")
    create_time: Optional[datetime] = Field(default=None, description="创建时间")
    update_by: Optional[str] = Field(default=None, description="更新者")
    update_time: Optional[datetime] = Field(default=None, description="更新时间")
    remark: Optional[str] = Field(default=None, description="备注")


class AdminUserScDetailModel(BaseModel):
    """市场部管理员用户详情模型（含 password，仅详情接口使用）"""

    model_config = ConfigDict(from_attributes=True)

    user_id: Optional[int] = Field(default=None, description="用户ID")
    dept_id: Optional[int] = Field(default=None, description="部门ID")
    nick_name: Optional[str] = Field(default=None, description="用户昵称")
    user_type: Optional[str] = Field(default=None, description="系统身份（0系统用户）")
    email: Optional[str] = Field(default=None, description="用户邮箱")
    phonenumber: Optional[str] = Field(default=None, description="手机号码")
    sex: Optional[str] = Field(default=None, description="用户性别（0男 1女 2未知）")
    avatar: Optional[str] = Field(default=None, description="头像地址")
    password: Optional[str] = Field(default=None, description="密码（加密存储）")
    status: Optional[str] = Field(default=None, description="帐号状态（0正常 1停用）")
    del_flag: Optional[str] = Field(default=None, description="删除标志（0存在 2删除）")
    login_ip: Optional[str] = Field(default=None, description="最后登录IP")
    login_date: Optional[datetime] = Field(default=None, description="最后登录时间")
    create_by: Optional[str] = Field(default=None, description="创建者")
    create_time: Optional[datetime] = Field(default=None, description="创建时间")
    update_by: Optional[str] = Field(default=None, description="更新者")
    update_time: Optional[datetime] = Field(default=None, description="更新时间")
    remark: Optional[str] = Field(default=None, description="备注")


class AdminUserScPageQueryModel(BaseModel):
    """分页查询模型"""

    page_num: int = Field(default=1, description="当前页码")
    page_size: int = Field(default=20, description="每页记录数")
    keyword: Optional[str] = Field(default=None, description="关键词（模糊匹配账号/昵称/手机号）")


class AdminUserScUpdateModel(BaseModel):
    """更新管理员请求模型（所有字段可选，仅传需要更新的字段）"""

    password: Optional[str] = Field(default=None, description="密码（若提供将重新 bcrypt 哈希）")
    nick_name: Optional[str] = Field(default=None, description="用户昵称")
    dept_id: Optional[int] = Field(default=None, description="部门ID")
    user_type: Optional[str] = Field(default=None, description="系统身份（0系统用户）")
    email: Optional[str] = Field(default=None, description="用户邮箱")
    phonenumber: Optional[str] = Field(default=None, description="手机号码")
    sex: Optional[str] = Field(default=None, description="用户性别（0男 1女 2未知）")
    avatar: Optional[str] = Field(default=None, description="头像地址")
    status: Optional[str] = Field(default=None, description="帐号状态（0正常 1停用）")
    remark: Optional[str] = Field(default=None, description="备注")


class AdminUserScPasswordUpdateModel(BaseModel):
    """当前登录管理员修改自身密码的请求模型"""

    password: str = Field(..., min_length=6, description="新密码（明文，服务端 bcrypt 哈希）")


class DeleteAdminUserScModel(BaseModel):
    """删除模型"""

    ids: str = Field(..., description="需要删除的用户ID列表，多个以逗号分隔")
