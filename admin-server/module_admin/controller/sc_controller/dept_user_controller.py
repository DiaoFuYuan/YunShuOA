"""
部门用户查询接口 - 需要登录认证
用于根据部门路径获取该部门及其子部门下的所有用户信息
"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from config.get_db import get_db
from module_admin.service.sys_service.login_service import LoginService
from module_admin.service.sys_service.user_service import UserService
from utils.log_util import logger
from utils.page_util import PageResponseModel
from utils.response_util import ResponseUtil

# 创建 router，需要登录认证
deptUserController = APIRouter(prefix='/system/dept_user', dependencies=[Depends(LoginService.get_current_user)])


@deptUserController.get(
    '/listByDeptPath', response_model=PageResponseModel
)
async def get_users_by_dept_path(
    dept_path: str = Query(..., description='部门路径，如 "遂宁分公司/蓬溪分公司/集客部/高质量发展服务中心"'),
    page_num: int = Query(default=1, description='当前页码'),
    page_size: int = Query(default=100, description='每页记录数'),
    query_db: AsyncSession = Depends(get_db),
):
    """
    根据部门路径获取该部门及其子部门下的所有用户（需要登录）

    部门路径格式：用 `/` 分隔各级部门名称
    - 示例1: "遂宁分公司/蓬溪分公司/集客部" 获取蓬溪分公司集客部下的所有成员
    - 示例2: "遂宁分公司/蓬溪分公司/集客部/高质量发展服务中心" 获取高质量发展服务中心下的所有成员
    """
    try:
        user_list_result = await UserService.get_users_by_dept_path_services(
            query_db, dept_path, page_num, page_size
        )
        logger.info(f'根据部门路径 [{dept_path}] 获取用户列表成功')
        return ResponseUtil.success(model_content=user_list_result)
    except ValueError as e:
        return ResponseUtil.failure(msg=str(e))
    except Exception as e:
        logger.error(f'根据部门路径获取用户列表失败: {e}')
        return ResponseUtil.failure(msg='获取用户列表失败')
