import asyncio
import json
import os
import secrets
import time
from datetime import datetime
from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Literal, Optional, Union
from pydantic_validation_decorator import ValidateFields
from config.env import UploadConfig
from config.get_db import get_db
from module_admin.annotation.log_annotation import Log
from module_admin.aspect.data_scope import GetDataScope
from module_admin.aspect.interface_auth import CheckUserInterfaceAuth
from module_admin.entity.vo.sys_vo.dept_vo import DeptModel
from module_admin.entity.vo.sys_vo.user_vo import (
    AddUserModel,
    BatchResetPwdModel,
    CrudUserRoleModel,
    CurrentUserModel,
    DeleteUserModel,
    EditUserModel,
    ResetPasswordModel,
    ResetUserModel,
    UserDetailModel,
    UserIdModel,
    UserInfoModel,
    UserPageQueryModel,
    UserProfileModel,
    UserRoleQueryModel,
    UserRoleResponseModel,
)
from module_admin.service.sys_service.login_service import CurrentUserModel, LoginService
from module_admin.service.sys_service.user_service import UserService
from module_admin.service.sys_service.role_service import RoleService
from module_admin.service.sys_service.dept_service import DeptService
from module_admin.dao.sys_dao.user_dao import UserDao
from config.enums import BusinessType
from exceptions.exception import ServiceException
from utils.common_util import bytes2file_response
from utils.import_task_manager import import_task_manager
from utils.log_util import logger
from utils.data_scope_util import SPECIALTY_ADMIN_ROLES
from utils.page_util import PageResponseModel
from utils.pwd_util import PwdUtil
from utils.response_util import ResponseUtil
from utils.rsa_util import rsa_decrypt_password

userController = APIRouter(prefix='/system/user', dependencies=[Depends(LoginService.get_current_user)])


def _is_specialty_admin_operator(current_user: CurrentUserModel) -> bool:
    """当前登录人是否为专业管理员（数据范围=部门树第4级服务中心）。

    专业管理员在用户管理里的职责被限定在本服务中心，不能给用户指定/更改归属部门。
    """
    return bool(SPECIALTY_ADMIN_ROLES & {str(role_key).lower() for role_key in (current_user.roles or [])})


@userController.get('/deptTree', dependencies=[Depends(CheckUserInterfaceAuth('system:user:list'))])
async def get_system_dept_tree(
    request: Request, query_db: AsyncSession = Depends(get_db), data_scope_sql: str = Depends(GetDataScope('SysDept'))
):
    dept_query_result = await DeptService.get_dept_tree_services(query_db, DeptModel(**{}), data_scope_sql)
    logger.info('获取成功')

    return ResponseUtil.success(data=dept_query_result)


@userController.get(
    '/list', response_model=PageResponseModel, dependencies=[Depends(CheckUserInterfaceAuth('system:user:list'))]
)
async def get_system_user_list(
    request: Request,
    user_page_query: UserPageQueryModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    # 获取分页数据
    user_page_query_result = await UserService.get_user_list_services(
        query_db, user_page_query, data_scope_sql, is_page=True
    )
    logger.info('获取成功')

    return ResponseUtil.success(model_content=user_page_query_result)


@userController.get(
    '/listByDeptPath', response_model=PageResponseModel, dependencies=[]
)
async def get_users_by_dept_path(
    request: Request,
    dept_path: str = Query(..., description='部门路径，如 "遂宁分公司/蓬溪分公司/集客部/高质量发展服务中心"'),
    page_num: int = Query(default=1, description='当前页码'),
    page_size: int = Query(default=100, description='每页记录数'),
    query_db: AsyncSession = Depends(get_db),
):
    """
    根据部门路径获取该部门及其子部门下的所有用户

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


@userController.post('', dependencies=[Depends(CheckUserInterfaceAuth('system:user:add'))])
@ValidateFields(validate_model='add_user')
@Log(title='用户管理', business_type=BusinessType.INSERT)
async def add_system_user(
    request: Request,
    add_user: AddUserModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    dept_data_scope_sql: str = Depends(GetDataScope('SysDept')),
    role_data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    # 专业管理员无权指定归属部门：新增用户固定为本人的服务中心
    if _is_specialty_admin_operator(current_user) and current_user.user.dept_id:
        add_user.dept_id = current_user.user.dept_id
    if not current_user.user.admin:
        await DeptService.check_dept_data_scope_services(query_db, add_user.dept_id, dept_data_scope_sql)
        await RoleService.check_role_data_scope_services(
            query_db, ','.join([str(item) for item in add_user.role_ids]), role_data_scope_sql
        )
    if not add_user.password:
        # 手填密码优先；未填写时使用统一默认初始密码（参数配置 sys.user.initPassword 优先，
        # 未配置时使用内置默认值，与批量导入保持一致）
        add_user.password = await UserService.resolve_default_init_password_services(request.app.state.redis)
    add_user.password = PwdUtil.get_password_hash(add_user.password)
    add_user.create_by = current_user.user.phonenumber
    add_user.create_time = datetime.now()
    add_user.update_by = current_user.user.phonenumber
    add_user.update_time = datetime.now()
    add_user_result = await UserService.add_user_services(query_db, add_user)
    logger.info(add_user_result.message)

    return ResponseUtil.success(msg=add_user_result.message)


@userController.put('', dependencies=[Depends(CheckUserInterfaceAuth('system:user:edit'))])
@ValidateFields(validate_model='edit_user')
@Log(title='用户管理', business_type=BusinessType.UPDATE)
async def edit_system_user(
    request: Request,
    edit_user: EditUserModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    user_data_scope_sql: str = Depends(GetDataScope('SysUser')),
    dept_data_scope_sql: str = Depends(GetDataScope('SysDept')),
    role_data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    await UserService.check_user_allowed_services(query_db, edit_user)
    # 专业管理员禁止更改用户归属部门：无论提交什么部门，均沿用目标用户当前部门
    if _is_specialty_admin_operator(current_user):
        existing_user = await UserDao.get_user_by_id_any(query_db, edit_user.user_id)
        if existing_user is not None:
            edit_user.dept_id = existing_user.dept_id
    if not current_user.user.admin:
        await UserService.check_user_data_scope_services(query_db, edit_user.user_id, user_data_scope_sql)
        await DeptService.check_dept_data_scope_services(query_db, edit_user.dept_id, dept_data_scope_sql)
        await RoleService.check_role_data_scope_services(
            query_db, ','.join([str(item) for item in edit_user.role_ids]), role_data_scope_sql
        )
    edit_user.update_by = current_user.user.phonenumber
    edit_user.update_time = datetime.now()
    edit_user_result = await UserService.edit_user_services(query_db, edit_user)
    logger.info(edit_user_result.message)

    return ResponseUtil.success(msg=edit_user_result.message)


@userController.delete('/{user_ids}', dependencies=[Depends(CheckUserInterfaceAuth('system:user:remove'))])
@Log(title='用户管理', business_type=BusinessType.DELETE)
async def delete_system_user(
    request: Request,
    user_ids: str,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    user_id_list = []
    if user_ids:
        raw_user_ids = user_ids.strip()
        try:
            if raw_user_ids.startswith('[') and raw_user_ids.endswith(']'):
                parsed_ids = json.loads(raw_user_ids)
                if not isinstance(parsed_ids, list):
                    raise ValueError('user_ids is not a list')
                user_id_list = [int(item) for item in parsed_ids if str(item).strip()]
            else:
                user_id_list = [int(item) for item in raw_user_ids.split(',') if item.strip()]
            user_id_list = list(dict.fromkeys(user_id_list))
        except Exception:
            return ResponseUtil.failure(msg='用户id格式错误')
    if user_id_list:
        if current_user.user.user_id in user_id_list:
            logger.warning('当前登录用户不能删除')

            return ResponseUtil.failure(msg='当前登录用户不能删除')
        for user_id in user_id_list:
            await UserService.check_user_allowed_services(query_db, UserIdModel(user_id=user_id))
            if not current_user.user.admin:
                await UserService.check_user_data_scope_services(query_db, user_id, data_scope_sql)
    normalized_user_ids = ','.join([str(item) for item in user_id_list])
    delete_user = DeleteUserModel(
        user_ids=normalized_user_ids, update_by=current_user.user.phonenumber, update_time=datetime.now()
    )
    delete_user_result = await UserService.delete_user_services(query_db, delete_user)
    logger.info(delete_user_result.message)

    return ResponseUtil.success(msg=delete_user_result.message)


@userController.put('/resetPwd', dependencies=[Depends(CheckUserInterfaceAuth('system:user:resetPwd'))])
@Log(title='用户管理', business_type=BusinessType.UPDATE)
async def reset_system_user_pwd(
    request: Request,
    reset_user: EditUserModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    await UserService.check_user_allowed_services(query_db, reset_user)
    if not current_user.user.admin:
        await UserService.check_user_data_scope_services(query_db, reset_user.user_id, data_scope_sql)
    # ── RSA 解密密码（优先 cipher 字段，兼容明文 password） ──
    raw_password = reset_user.password or ''
    if reset_user.password_cipher:
        try:
            raw_password = rsa_decrypt_password(reset_user.password_cipher, reset_user.kid)
        except Exception as e:
            logger.warning(f'RSA password decryption failed in resetPwd: {e}')
            return ResponseUtil.failure(msg='密码解密失败，请刷新页面重试')
    if not raw_password:
        return ResponseUtil.failure(msg='重置密码不能为空')
    edit_user = EditUserModel(
        user_id=reset_user.user_id,
        password=PwdUtil.get_password_hash(raw_password),
        update_by=current_user.user.phonenumber,
        update_time=datetime.now(),
        type='pwd',
    )
    edit_user_result = await UserService.edit_user_services(query_db, edit_user)
    logger.info(edit_user_result.message)

    return ResponseUtil.success(msg=edit_user_result.message)


@userController.put('/resetPwdBatch', dependencies=[Depends(CheckUserInterfaceAuth('system:user:resetPwd'))])
@Log(title='用户管理', business_type=BusinessType.UPDATE)
async def reset_system_user_pwd_batch(
    request: Request,
    batch_reset: BatchResetPwdModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    """批量重置用户密码为统一初始密码。

    - 密码不从前端接收；统一取参数配置 sys.user.initPassword（当前 112233），
      与「单个新增 / 批量导入」共用同一来源，避免前端再硬编码默认密码。
    - 逐用户容错：无权操作（超管 / 超出数据范围）的用户只跳过并汇总提示，
      不让整批失败（与批量导入的逐行容错一致）。
    """
    # bcrypt(cost=12) 单次约 200~300ms，100 人逐个哈希会让请求超过网关超时；
    # 本操作是「统一改为同一个已知初始密码」，共用同一哈希不影响校验结果。
    hashed_password = PwdUtil.get_password_hash(
        await UserService.resolve_default_init_password_services(request.app.state.redis)
    )
    # 先逐个做权限/存在性校验（都是主键查询，几十人也在毫秒级），
    # 通过的用户收集起来一次性 UPDATE 落库：
    # 原来逐用户走 edit_user_services 会产生 N 次详情查询 + N 次 commit，
    # 上百人时前端全局遮罩要挂好几秒。
    allowed_user_ids: list[int] = []
    skipped_messages: list[str] = []
    for user_id in batch_reset.user_ids:
        try:
            # 选中后可能已被其他管理员删除：必须先确认用户仍存在，
            # 否则后续校验/更新会对不存在的行静默通过或抛异常。
            if await UserDao.get_user_by_id_any(query_db, user_id) is None:
                skipped_messages.append(f'用户ID {user_id}：用户不存在')
                continue
            await UserService.check_user_allowed_services(query_db, UserIdModel(user_id=user_id))
            if not current_user.user.admin:
                await UserService.check_user_data_scope_services(query_db, user_id, data_scope_sql)
        except ServiceException as e:
            skipped_messages.append(f'用户ID {user_id}：{e.message}')
            continue
        allowed_user_ids.append(user_id)

    success_count = len(allowed_user_ids)
    if success_count == 0:
        return ResponseUtil.failure(msg='密码重置失败：' + '；'.join(skipped_messages))

    await UserDao.reset_user_password_batch_dao(
        query_db,
        allowed_user_ids,
        hashed_password,
        current_user.user.phonenumber,
        datetime.now(),
    )
    await query_db.commit()
    message = f'已将 {success_count} 名用户的密码重置为初始密码'
    if skipped_messages:
        message += f'，跳过 {len(skipped_messages)} 名（' + '；'.join(skipped_messages) + '）'
    logger.info(message)

    return ResponseUtil.success(msg=message)


@userController.put('/changeStatus', dependencies=[Depends(CheckUserInterfaceAuth('system:user:edit'))])
@Log(title='用户管理', business_type=BusinessType.UPDATE)
async def change_system_user_status(
    request: Request,
    change_user: EditUserModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    await UserService.check_user_allowed_services(query_db, change_user)
    if not current_user.user.admin:
        await UserService.check_user_data_scope_services(query_db, change_user.user_id, data_scope_sql)
    edit_user = EditUserModel(
        user_id=change_user.user_id,
        status=change_user.status,
        update_by=current_user.user.phonenumber,
        update_time=datetime.now(),
        type='status',
    )
    edit_user_result = await UserService.edit_user_services(query_db, edit_user)
    logger.info(edit_user_result.message)

    return ResponseUtil.success(msg=edit_user_result.message)


@userController.get('/profile', response_model=UserProfileModel)
async def query_detail_system_user_profile(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    profile_user_result = await UserService.user_profile_services(query_db, current_user.user.user_id)
    logger.info(f'获取user_id为{current_user.user.user_id}的信息成功')

    return ResponseUtil.success(model_content=profile_user_result)


@userController.get('/checkPhone', dependencies=[Depends(CheckUserInterfaceAuth('system:user:list'))])
async def check_phone_unique(
    request: Request,
    phonenumber: str = Query(..., description='手机号码'),
    query_db: AsyncSession = Depends(get_db),
):
    """检查手机号或同名账号是否已存在于 sys_user"""
    user = await UserService.get_existing_user_by_account_or_phone_services(query_db, phonenumber)
    return ResponseUtil.success(data={'exists': user is not None})


@userController.get(
    '/{user_id}', response_model=UserDetailModel, dependencies=[Depends(CheckUserInterfaceAuth('system:user:query'))]
)
@userController.get(
    '/', response_model=UserDetailModel, dependencies=[Depends(CheckUserInterfaceAuth('system:user:query'))]
)
async def query_detail_system_user(
    request: Request,
    user_id: Optional[Union[int, Literal['']]] = '',
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    if user_id and not current_user.user.admin:
        await UserService.check_user_data_scope_services(query_db, user_id, data_scope_sql)
    detail_user_result = await UserService.user_detail_services(query_db, user_id)
    logger.info(f'获取user_id为{user_id}的信息成功')

    return ResponseUtil.success(model_content=detail_user_result)


@userController.post('/profile/avatar')
@Log(title='个人信息', business_type=BusinessType.UPDATE)
async def change_system_user_profile_avatar(
    request: Request,
    avatarfile: UploadFile = File(...),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    avatar_bytes = await avatarfile.read() if avatarfile else b''
    if not avatar_bytes:
        return ResponseUtil.failure(msg='上传图片异常，请联系管理员')
    if current_user.user.admin:
        return ResponseUtil.failure(msg='超级管理员暂不支持头像操作')

    # 统一存储为文件（不再写入 avatar_blob 列）
    content_type = (avatarfile.content_type or '').lower()
    ext = os.path.splitext(avatarfile.filename or 'avatar.jpg')[1].lower()
    if not ext or ext not in ('.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'):
        if 'jpeg' in content_type or 'jpg' in content_type:
            ext = '.jpg'
        elif 'png' in content_type:
            ext = '.png'
        elif 'webp' in content_type:
            ext = '.webp'
        elif 'gif' in content_type:
            ext = '.gif'
        else:
            ext = '.jpg'
    filename = f"{int(time.time())}_{secrets.token_hex(6)}{ext}"
    file_path = os.path.join(UploadConfig.AVATAR_PATH, filename)
    with open(file_path, 'wb') as target:
        target.write(avatar_bytes)
    avatar_url = f"{UploadConfig.AVATAR_URL_PREFIX}/{filename}"

    try:
        await UserDao.edit_user_dao(
            query_db,
            dict(
                user_id=current_user.user.user_id,
                avatar=avatar_url,
                update_by=current_user.user.phonenumber,
                update_time=datetime.now(),
            ),
        )
        await query_db.commit()
        logger.info('更新成功')
        return ResponseUtil.success(dict_content={'imgUrl': avatar_url}, msg='更新成功')
    except Exception as e:
        await query_db.rollback()
        raise e


@userController.delete('/profile/avatar')
@Log(title='个人信息', business_type=BusinessType.UPDATE)
async def clear_system_user_profile_avatar(
    request: Request,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    if current_user.user.admin:
        return ResponseUtil.failure(msg='超级管理员暂不支持头像操作')
    try:
        await UserDao.edit_user_dao(
            query_db,
            dict(
                user_id=current_user.user.user_id,
                avatar='',
                update_by=current_user.user.phonenumber,
                update_time=datetime.now(),
            ),
        )
        await query_db.commit()
        logger.info('更新成功')
        return ResponseUtil.success(msg='更新成功')
    except Exception as e:
        await query_db.rollback()
        raise e


@userController.put('/profile')
@Log(title='个人信息', business_type=BusinessType.UPDATE)
async def change_system_user_profile_info(
    request: Request,
    user_info: UserInfoModel,
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    if current_user.user.admin:
        raw = user_info.model_dump(exclude_unset=True)
        allowed = {k: v for k, v in raw.items() if k in {'dept_id', 'nick_name', 'email', 'phonenumber', 'sex'}}
        allowed.update(
            dict(
                user_id=current_user.user.user_id,
                update_by=current_user.user.phonenumber,
                update_time=datetime.now(),
            )
        )
        try:
            await UserDao.edit_admin_user_dao(query_db, allowed)
            await query_db.commit()
            logger.info('更新成功')
            return ResponseUtil.success(msg='更新成功')
        except Exception as e:
            await query_db.rollback()
            raise e
    edit_user = EditUserModel(
        **user_info.model_dump(exclude_unset=True, exclude={'role_ids', 'post_ids'}),
        user_id=current_user.user.user_id,
        update_by=current_user.user.phonenumber,
        update_time=datetime.now(),
        role_ids=current_user.user.role_ids.split(',') if current_user.user.role_ids else [],
        post_ids=current_user.user.post_ids.split(',') if current_user.user.post_ids else [],
        role=current_user.user.role,
    )
    edit_user_result = await UserService.edit_user_services(query_db, edit_user)
    logger.info(edit_user_result.message)

    return ResponseUtil.success(msg=edit_user_result.message)


@userController.put('/profile/updatePwd')
@Log(title='个人信息', business_type=BusinessType.UPDATE)
async def reset_system_user_password(
    request: Request,
    reset_password: ResetPasswordModel = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
):
    # ── RSA 解密密码（优先 cipher 字段） ──
    old_pw = reset_password.old_password or ''
    new_pw = reset_password.new_password or ''
    if reset_password.old_password_cipher and reset_password.new_password_cipher:
        try:
            old_pw = rsa_decrypt_password(reset_password.old_password_cipher, reset_password.kid)
            new_pw = rsa_decrypt_password(reset_password.new_password_cipher, reset_password.kid)
        except Exception as e:
            logger.warning(f'RSA password decryption failed in updatePwd: {e}')
            return ResponseUtil.failure(msg='密码解密失败，请刷新页面重试')

    reset_user = ResetUserModel(
        user_id=current_user.user.user_id,
        old_password=old_pw,
        password=new_pw,
        update_by=current_user.user.phonenumber,
        update_time=datetime.now(),
    )
    reset_user_result = await UserService.reset_user_services(query_db, reset_user)
    logger.info(reset_user_result.message)

    return ResponseUtil.success(msg=reset_user_result.message)


@userController.post('/importData', dependencies=[Depends(CheckUserInterfaceAuth('system:user:import'))])
@Log(title='用户管理', business_type=BusinessType.IMPORT)
async def batch_import_system_user(
    request: Request,
    file: UploadFile = File(...),
    update_support: bool = Query(),
    async_mode: bool = Query(default=False),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    user_data_scope_sql: str = Depends(GetDataScope('SysUser')),
    dept_data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    if async_mode:
        # 先读取文件内容（避免后台任务时文件已被关闭）
        file_content = await file.read()
        task = import_task_manager.create_task(file_name=file.filename or '')
        asyncio.create_task(
            _run_import_in_background(
                task, request, file_content, file.filename or '', update_support, current_user,
                user_data_scope_sql, dept_data_scope_sql,
            )
        )
        logger.info(f'导入任务已创建: {task.task_id}, 文件: {file.filename}')
        return ResponseUtil.success(data={'task_id': task.task_id}, msg='导入任务已提交')
    else:
        batch_import_result = await UserService.batch_import_user_services(
            request, query_db, file, update_support, current_user, user_data_scope_sql, dept_data_scope_sql
        )
        logger.info(batch_import_result.message)

    return ResponseUtil.success(msg=batch_import_result.message)



async def _flush_import_progress(task):
    """多进程下每秒把进度刷到 Redis，使任意 worker 都能查到最新 processed。"""
    try:
        while True:
            await asyncio.sleep(1.0)
            import_task_manager.sync_task(task)
    except asyncio.CancelledError:
        pass
    except Exception as exc:  # noqa: BLE001 - 进度刷新失败不影响导入本身
        logger.warning(f'导入任务 {task.task_id} 进度刷新异常: {exc}')


async def _run_import_in_background(
    task, request, file_content: bytes, file_name: str, update_support, current_user,
    user_data_scope_sql, dept_data_scope_sql,
):
    flush_task = asyncio.create_task(_flush_import_progress(task))
    try:
        logger.info(f'导入任务 {task.task_id} 开始执行, 文件: {file_name}, 内容大小: {len(file_content)} bytes')
        from config.database import AsyncSessionLocal
        from io import BytesIO
        from fastapi import UploadFile

        # 用内存中的文件内容构造 UploadFile
        fake_file = UploadFile(filename=file_name, file=BytesIO(file_content))

        async with AsyncSessionLocal() as db:
            result = await UserService.batch_import_user_services(
                request, db, fake_file, update_support, current_user,
                user_data_scope_sql, dept_data_scope_sql,
                import_task=task,
            )
            msg = result.message if hasattr(result, 'message') else '导入完成'
            logger.info(f'导入任务 {task.task_id} 完成: {msg[:100]}')
            import_task_manager.complete_task(
                task.task_id,
                success=task.processed,
                skipped=task.total - task.processed if task.processed < task.total else 0,
                message=msg,
            )
    except Exception as e:
        logger.error(f'导入任务 {task.task_id} 失败: {e}')
        import_task_manager.fail_task(task.task_id, str(e))
    finally:
        flush_task.cancel()


@userController.get(
    '/importProgress/{task_id}',
    dependencies=[Depends(CheckUserInterfaceAuth('system:user:import'))],
)
async def get_import_progress(task_id: str):
    task = import_task_manager.get_task(task_id)
    if not task:
        return ResponseUtil.failure(msg='任务不存在或已过期')
    return ResponseUtil.success(data=task.to_dict())


@userController.post('/importTemplate', dependencies=[Depends(CheckUserInterfaceAuth('system:user:import'))])
async def export_system_user_template(request: Request, query_db: AsyncSession = Depends(get_db)):
    user_import_template_result = await UserService.get_user_import_template_services()
    logger.info('获取成功')

    return ResponseUtil.streaming(data=bytes2file_response(user_import_template_result))


@userController.post('/export', dependencies=[Depends(CheckUserInterfaceAuth('system:user:export'))])
@Log(title='用户管理', business_type=BusinessType.EXPORT)
async def export_system_user_list(
    request: Request,
    user_page_query: UserPageQueryModel = Form(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    data_scope_sql: str = Depends(GetDataScope('SysUser')),
):
    # 获取全量数据
    user_query_result = await UserService.get_user_list_services(
        query_db, user_page_query, data_scope_sql, is_page=False
    )
    user_export_result = await UserService.export_user_list_services(user_query_result)
    logger.info('导出成功')

    return ResponseUtil.streaming(data=bytes2file_response(user_export_result))


@userController.get(
    '/authRole/{user_id}',
    response_model=UserRoleResponseModel,
    dependencies=[Depends(CheckUserInterfaceAuth('system:user:query'))],
)
async def get_system_allocated_role_list(request: Request, user_id: int, query_db: AsyncSession = Depends(get_db)):
    user_role_query = UserRoleQueryModel(user_id=user_id)
    user_role_allocated_query_result = await UserService.get_user_role_allocated_list_services(
        query_db, user_role_query
    )
    logger.info('获取成功')

    return ResponseUtil.success(model_content=user_role_allocated_query_result)


@userController.put(
    '/authRole',
    response_model=UserRoleResponseModel,
    dependencies=[Depends(CheckUserInterfaceAuth('system:user:edit'))],
)
@Log(title='用户管理', business_type=BusinessType.GRANT)
async def update_system_role_user(
    request: Request,
    user_id: int = Query(),
    role_ids: str = Query(),
    query_db: AsyncSession = Depends(get_db),
    current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    user_data_scope_sql: str = Depends(GetDataScope('SysUser')),
    role_data_scope_sql: str = Depends(GetDataScope('SysDept')),
):
    if not current_user.user.admin:
        await UserService.check_user_data_scope_services(query_db, user_id, user_data_scope_sql)
        await RoleService.check_role_data_scope_services(query_db, role_ids, role_data_scope_sql)
    add_user_role_result = await UserService.add_user_role_services(
        query_db, CrudUserRoleModel(user_id=user_id, role_ids=role_ids)
    )
    logger.info(add_user_role_result.message)

    return ResponseUtil.success(msg=add_user_role_result.message)
