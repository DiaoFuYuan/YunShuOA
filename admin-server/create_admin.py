import asyncio
import sys
import os
from datetime import datetime


def _parse_args(argv: list[str]) -> tuple[str, str, str]:
    username = 'admin'
    password = 'admin123'
    nickname = '超级管理员'

    for i in range(len(argv)):
        if argv[i] == '--username' and i + 1 < len(argv):
            username = argv[i + 1]
        elif argv[i] == '--password' and i + 1 < len(argv):
            password = argv[i + 1]
        elif argv[i] == '--nickname' and i + 1 < len(argv):
            nickname = argv[i + 1]

    return username, password, nickname


async def create_admin(phonenumber, password, nick_name='管理员'):
    sys.path.append(os.getcwd())

    from sqlalchemy import select
    from config.database import AsyncSessionLocal
    from module_admin.entity.do.sys_do.role_do import SysRole
    from module_admin.entity.do.sys_do.user_do import SysUser, SysUserRole
    from utils.pwd_util import PwdUtil

    async with AsyncSessionLocal() as session:
        try:
            # 1. 检查或创建管理员角色
            role_result = await session.execute(select(SysRole).where(SysRole.role_key == 'admin'))
            admin_role = role_result.scalars().first()
            if not admin_role:
                print("创建 'admin' 角色...")
                admin_role = SysRole(
                    role_name='超级管理员',
                    role_key='admin',
                    role_sort=1,
                    data_scope='1',
                    status='0',
                    del_flag='0',
                    create_by='system',
                    create_time=datetime.now(),
                )
                session.add(admin_role)
                await session.flush()  # 获取生成的 role_id
            else:
                print(f"'admin' 角色已存在 (ID: {admin_role.role_id})")

            # 2. 检查或创建用户
            user_result = await session.execute(select(SysUser).where(SysUser.phonenumber == phonenumber))
            user = user_result.scalars().first()

            if not user:
                print(f"创建用户 '{phonenumber}'...")
                user = SysUser(
                    dept_id=103,  # 默认研发部门
                    phonenumber=phonenumber,
                    nick_name=nick_name,
                    user_type='00',
                    password=PwdUtil.get_password_hash(password),
                    status='0',
                    del_flag='0',
                    create_by='system',
                    create_time=datetime.now(),
                )
                session.add(user)
                await session.flush()  # 获取生成的 user_id
            else:
                print(f"用户 '{phonenumber}' 已存在，更新密码...")
                user.password = PwdUtil.get_password_hash(password)
                user.update_time = datetime.now()

            # 3. 关联用户和角色
            user_role_result = await session.execute(
                select(SysUserRole).where(
                    (SysUserRole.user_id == user.user_id) & (SysUserRole.role_id == admin_role.role_id)
                )
            )
            if not user_role_result.scalars().first():
                print(f"为用户 '{phonenumber}' 分配管理员权限...")
                user_role = SysUserRole(user_id=user.user_id, role_id=admin_role.role_id)
                session.add(user_role)
            else:
                print(f"用户 '{phonenumber}' 已拥有管理员权限")

            await session.commit()
            print(f"成功！管理员账户 '{phonenumber}' 已准备就绪。")

        except Exception as e:
            await session.rollback()
            print(f'错误: {str(e)}')
            raise e


if __name__ == '__main__':
    username, password, nickname = _parse_args(sys.argv)
    sys.argv = [sys.argv[0]]
    asyncio.run(create_admin(username, password, nickname))
