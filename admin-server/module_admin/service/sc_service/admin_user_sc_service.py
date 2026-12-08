"""
市场部管理员用户（sys_admin_user_sc）业务逻辑层
"""
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.dao.sc_dao.admin_user_sc_dao import AdminUserScDao
from module_admin.entity.vo.common_vo.common_vo import CrudResponseModel
from module_admin.entity.vo.sc_vo.admin_user_sc_vo import (
    AdminUserScDetailModel,
    AdminUserScModel,
    AdminUserScPageQueryModel,
    AdminUserScUpdateModel,
    DeleteAdminUserScModel,
)
from utils.log_util import logger
from utils.pwd_util import PwdUtil


class AdminUserScService:
    """市场部管理员用户服务层"""

    @classmethod
    async def get_admin_user_sc_list_services(
        cls,
        query_db: AsyncSession,
        query_object: AdminUserScPageQueryModel,
        is_page: bool = False,
        timer: object = None,
    ):
        """获取管理员用户列表（分页）"""
        return await AdminUserScDao.get_admin_user_sc_list(
            query_db, query_object, is_page, timer=timer
        )

    @classmethod
    async def get_admin_user_sc_detail_services(
        cls, query_db: AsyncSession, user_id: int
    ):
        """获取单个管理员用户详情"""
        detail = await AdminUserScDao.get_admin_user_sc_detail_by_id(query_db, user_id)
        if detail:
            return AdminUserScDetailModel.model_validate(detail)
        return AdminUserScDetailModel()

    @classmethod
    async def edit_admin_user_sc_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        user_id: int,
        page_object: AdminUserScUpdateModel,
    ):
        """更新管理员用户（部分字段更新）"""
        try:
            existing = await AdminUserScDao.get_admin_user_sc_detail_by_id(
                query_db, user_id
            )
            if existing is None:
                return CrudResponseModel(
                    is_success=False, message="修改失败，数据不存在"
                )

            payload = page_object.model_dump(exclude_unset=True)
            if not payload:
                return CrudResponseModel(
                    is_success=False, message="修改失败，无更新数据"
                )

            # 如果修改了手机号，检查唯一性
            new_phone = payload.get("phonenumber")
            if new_phone:
                new_phone = new_phone.strip()
                if not new_phone:
                    return CrudResponseModel(
                        is_success=False, message="修改失败，手机号不能为空"
                    )
                payload["phonenumber"] = new_phone
                conflict = await AdminUserScDao.get_admin_user_sc_by_name(
                    query_db, new_phone
                )
                if conflict and conflict.user_id != user_id:
                    return CrudResponseModel(
                        is_success=False,
                        message=f"修改失败，手机号 '{new_phone}' 已存在",
                    )

            # 如果提供了密码，重新哈希
            if "password" in payload and payload["password"]:
                payload["password"] = PwdUtil.get_password_hash(payload["password"])
            elif "password" in payload:
                del payload["password"]  # 密码为空字符串则忽略

            await AdminUserScDao.edit_admin_user_sc(query_db, user_id, payload)
            await query_db.commit()
            logger.info(f"修改管理员用户成功: user_id={user_id}")
            return CrudResponseModel(is_success=True, message="修改成功")
        except Exception as e:
            await query_db.rollback()
            logger.error(f"修改管理员用户失败: {e}")
            raise e

    @classmethod
    async def change_self_password_services(
        cls,
        query_db: AsyncSession,
        user_id: int,
        password: str,
    ):
        """修改当前登录管理员自身密码（仅允许修改自己的密码）"""
        existing = await AdminUserScDao.get_admin_user_sc_detail_by_id(
            query_db, user_id
        )
        if existing is None:
            return CrudResponseModel(
                is_success=False, message="修改失败，用户数据不存在"
            )

        hashed_password = PwdUtil.get_password_hash(password)
        await AdminUserScDao.edit_admin_user_sc(
            query_db, user_id, {"password": hashed_password}
        )
        await query_db.commit()
        logger.info(f"管理员修改自身密码成功: user_id={user_id}")
        return CrudResponseModel(is_success=True, message="密码修改成功")

    @classmethod
    async def delete_admin_user_sc_services(
        cls,
        request: Request,
        query_db: AsyncSession,
        page_object: DeleteAdminUserScModel,
    ):
        """删除管理员用户（软删除）"""
        if page_object.ids:
            try:
                ids = [int(x.strip()) for x in page_object.ids.split(",") if x.strip()]
                if not ids:
                    return CrudResponseModel(
                        is_success=False, message="删除失败，ID为空"
                    )
                await AdminUserScDao.delete_admin_user_sc(query_db, ids)
                await query_db.commit()
                logger.info(f"删除管理员用户成功: ids={ids}")
                return CrudResponseModel(is_success=True, message="删除成功")
            except Exception as e:
                await query_db.rollback()
                logger.error(f"删除管理员用户失败: {e}")
                raise e
        return CrudResponseModel(is_success=False, message="删除失败，ID为空")
