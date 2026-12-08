"""
市场部管理员用户（sys_admin_user_sc）数据访问层
"""
from typing import Optional

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sys_do.user_do import AdminUserSc
from module_admin.entity.vo.sc_vo.admin_user_sc_vo import AdminUserScPageQueryModel
from utils.page_util import PageUtil


class AdminUserScDao:
    """市场部管理员用户数据库操作层"""

    @classmethod
    async def get_admin_user_sc_list(
        cls,
        db: AsyncSession,
        query_object: AdminUserScPageQueryModel,
        is_page: bool = False,
        timer: Optional[object] = None,
    ):
        """
        分页查询管理员用户列表（不返回 password 字段）

        :param db: 异步数据库会话
        :param query_object: 分页查询参数
        :param is_page: 是否开启分页
        :param timer: 可选 RequestTimer，用于记录各阶段耗时
        """
        keyword = (query_object.keyword or "").strip()

        # ── 构建 WHERE 条件 ──
        where_clauses = [AdminUserSc.del_flag == '0']
        if keyword:
            like = f"%{keyword}%"
            where_clauses.append(
                or_(
                    AdminUserSc.nick_name.like(like),
                    AdminUserSc.phonenumber.like(like),
                )
            )

        # ── 列表查询（不包含 password 字段）──
        query = select(
            AdminUserSc.user_id,
            AdminUserSc.dept_id,
            AdminUserSc.nick_name,
            AdminUserSc.user_type,
            AdminUserSc.email,
            AdminUserSc.phonenumber,
            AdminUserSc.sex,
            AdminUserSc.avatar,
            AdminUserSc.status,
            AdminUserSc.del_flag,
            AdminUserSc.login_ip,
            AdminUserSc.login_date,
            AdminUserSc.create_by,
            AdminUserSc.create_time,
            AdminUserSc.update_by,
            AdminUserSc.update_time,
            AdminUserSc.remark,
        )
        if where_clauses:
            query = query.where(*where_clauses)
        query = query.order_by(AdminUserSc.user_id.desc())

        # ── COUNT 查询 ──
        count_query = select(func.count(AdminUserSc.user_id))
        if where_clauses:
            count_query = count_query.where(*where_clauses)

        if timer:
            timer.mark("count_query_built")

        return await PageUtil.paginate(
            db,
            query,
            query_object.page_num,
            query_object.page_size,
            is_page,
            count_query=count_query,
            timer=timer,
        )

    @classmethod
    async def get_admin_user_sc_detail_by_id(cls, db: AsyncSession, user_id: int):
        """根据ID获取单条记录（含 password 字段）"""
        result = await db.execute(
            select(AdminUserSc).where(
                AdminUserSc.user_id == user_id,
                AdminUserSc.del_flag == '0',
            )
        )
        return result.scalars().first()

    @classmethod
    async def get_admin_user_sc_by_name(cls, db: AsyncSession, phonenumber: str):
        """根据手机号查询记录（用于唯一性校验，排除已删除）"""
        result = await db.execute(
            select(AdminUserSc).where(
                AdminUserSc.phonenumber == phonenumber,
                AdminUserSc.del_flag == '0',
            )
        )
        return result.scalars().first()

    @classmethod
    async def edit_admin_user_sc(cls, db: AsyncSession, user_id: int, payload: dict):
        """更新管理员用户（部分字段）"""
        await db.execute(
            update(AdminUserSc)
            .where(AdminUserSc.user_id == user_id)
            .values(**payload)
        )

    @classmethod
    async def delete_admin_user_sc(cls, db: AsyncSession, ids: list):
        """软删除管理员用户（设置 del_flag='2'）"""
        await db.execute(
            update(AdminUserSc)
            .where(AdminUserSc.user_id.in_(ids))
            .values(del_flag='2')
        )
