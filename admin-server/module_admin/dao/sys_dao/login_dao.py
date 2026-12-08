from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from module_admin.dao.sys_dao.user_dao import resolve_admin_login_models


async def login_by_account(db: AsyncSession, user_name: str, login_source: str | None = None):
    """
    根据账号查询管理后台可登录用户信息

    :param db: orm对象
    :param user_name: 用户账号
    :param login_source: 登录来源（jk/sc）
    :return: 用户对象
    """
    for admin_model in resolve_admin_login_models(login_source):
        user = (
            await db.execute(
                select(admin_model)
                .where(
                    (admin_model.phonenumber == user_name),
                    admin_model.del_flag == '0',
                )
                .distinct()
            )
        ).scalars().first()
        if user:
            return user
    return None
