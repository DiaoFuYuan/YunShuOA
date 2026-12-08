"""
业务模块分公司数据权限接入模板。

推荐接入步骤：
1. 在控制器接口上声明 `scope=Depends(GetBusinessScope())`
2. 列表/导出接口把 `scope.branch_name`、`scope.allowed_user_ids` 或 `scope.allowed_phones`
   透传给 service / dao，确保导出的数据和列表看到的数据口径一致
3. 详情/编辑/删除接口先取出目标记录，再通过 `allow_if_xxx` 判断记录是否属于当前管理员的数据范围
4. 单条接口统一用 `guard_scoped_record` 返回“记录不存在 / 无权访问”
5. 批量删除接口统一用 `guard_scoped_batch_ids` 做逐条校验，避免只校验按钮权限却漏掉数据权限

常用模板：

```python
@router.get('/{row_id}')
async def get_detail(
    row_id: int,
    query_db: AsyncSession = Depends(get_db),
    scope=Depends(GetBusinessScope()),
):
    detail = await XxxService.get_detail(query_db, row_id)
    guard_result = guard_scoped_record(
        detail,
        allow_if_branch_name(scope, detail.branch_field) if detail else False,
        missing_msg='记录不存在',
        forbidden_msg='无权查看其他分公司的数据',
    )
    if guard_result:
        return guard_result
    return ResponseUtil.success(model_content=detail)
```

WHY:
- 这套模板专门解决“新增模块时只拦了列表、忘记拦导出或详情”的历史问题。
- 集客管理员的数据权限规则不是看叶子部门，而是看四级部门树里的二级归属分公司。
"""

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Awaitable, Callable, Iterable, Optional, TypeVar

from config.get_db import get_db
from module_admin.entity.vo.sys_vo.user_vo import CurrentUserModel
from module_admin.service.sys_service.login_service import LoginService
from utils.response_util import ResponseUtil
from utils.data_scope_util import (
    BusinessScopeContext,
    allow_if_district,
    get_business_scope_context,
    matches_allowed_value,
    matches_branch_fields,
    matches_branch_name,
    matches_service_center,
    normalize_district_name,
    strip_all_spaces,
)

ScopedRecord = TypeVar('ScopedRecord')


class GetBusinessScope:
    """
    获取当前登录人的业务数据范围。

    WHY:
    - 业务模块后续都需要按“二级归属分公司”过滤数据，如果每个控制器都手写一遍，
      很容易在新增模块时漏掉导出、详情或删除接口。
    - 这里做成 FastAPI 依赖后，控制器只需要声明一个 scope 参数即可复用。
    """

    async def __call__(
        self,
        query_db: AsyncSession = Depends(get_db),
        current_user: CurrentUserModel = Depends(LoginService.get_current_user),
    ) -> BusinessScopeContext:
        return await get_business_scope_context(
            query_db, current_user.roles, current_user.user.dept_id,
            current_user_id=current_user.user.user_id,
            current_user_phone=getattr(current_user.user, 'phonenumber', None),
        )


def allow_if_branch_name(scope: BusinessScopeContext, value: Optional[str]) -> bool:
    """按单个分公司路径字段校验访问权限。"""
    if not scope.apply_scope:
        return True
    return matches_branch_name(value, scope.branch_name, scope.branch_aliases)


def allow_if_branch_fields(scope: BusinessScopeContext, values: Iterable[Optional[str]]) -> bool:
    """按多个部门快照字段兜底校验访问权限。"""
    if not scope.apply_scope:
        return True
    return matches_branch_fields(list(values), scope.branch_name, scope.branch_aliases)


def allow_if_phone(scope: BusinessScopeContext, phone: Optional[str]) -> bool:
    """按手机号白名单校验访问权限。"""
    if not scope.apply_scope:
        return True
    return matches_allowed_value(phone, scope.allowed_phones)


def allow_if_user_id(scope: BusinessScopeContext, user_id: Optional[int]) -> bool:
    """按用户ID白名单校验访问权限。"""
    if not scope.apply_scope:
        return True
    return bool(user_id and user_id in scope.allowed_user_ids)


def allow_if_specialty_wifi(scope: BusinessScopeContext, district: Optional[str], service_center: Optional[str]) -> bool:
    """wifi_data 类记录：区县 + 服务中心双条件校验（防跨区县同名中心）。"""
    if not scope.apply_scope or scope.scope_level != 'specialty':
        return True
    if not scope.specialty_active:
        return False
    return (normalize_district_name(district) == scope.core_district
            and matches_service_center(service_center, scope))


def allow_if_specialty_tasklist(scope: BusinessScopeContext, service_center: Optional[str], *, owner_phones=()) -> bool:
    """tasklist 类记录：全路径直接命中；短名命中时需归属人手机号兜底（防跨区县同名）。"""
    if not scope.apply_scope or scope.scope_level != 'specialty':
        return True
    if not scope.specialty_active:
        return any(matches_allowed_value(p, scope.allowed_phones) for p in owner_phones if p)
    if matches_service_center(service_center, scope):
        collapsed = strip_all_spaces(service_center)
        path = strip_all_spaces(scope.specialty_full_path)
        if collapsed == path:
            return True
        return any(matches_allowed_value(p, scope.allowed_phones) for p in owner_phones if p)
    return False


def allow_if_specialty_phone(scope: BusinessScopeContext, phone: Optional[str]) -> bool:
    """按服务中心用户手机号白名单校验（ckxs/qjgl 提交人）。"""
    if not scope.apply_scope or scope.scope_level != 'specialty':
        return True
    return matches_allowed_value(phone, scope.allowed_phones)


def scope_missing_response(msg: str = '记录不存在'):
    """统一返回资源不存在响应，避免各控制器文案和格式漂移。"""
    return ResponseUtil.failure(msg=msg)


def scope_forbidden_response(msg: str = '无权访问其他分公司的数据'):
    """统一返回分公司越权响应。"""
    return ResponseUtil.forbidden(msg=msg)


def guard_scoped_record(
    record: Optional[ScopedRecord],
    is_allowed: bool,
    *,
    missing_msg: str = '记录不存在',
    forbidden_msg: str = '无权访问其他分公司的数据',
):
    """
    统一处理“资源不存在 / 存在但越权”两类场景。

    WHY:
    - 详情、编辑、删除接口都会重复写这两段判断，长期演进后最容易出现返回文案和行为不一致。
    - 这里统一后，新模块只需要关心“怎么判断这条记录是否属于当前分公司”。
    """
    if not record:
        return scope_missing_response(missing_msg)
    if not is_allowed:
        return scope_forbidden_response(forbidden_msg)
    return None


def parse_digit_ids(ids_text: str) -> list[int]:
    """统一解析批量删除的 id 字符串。"""
    return [int(item) for item in ids_text.split(',') if item.strip().isdigit()]


async def guard_scoped_batch_ids(
    ids_text: str,
    loader: Callable[[int], Awaitable[Optional[ScopedRecord]]],
    checker: Callable[[ScopedRecord], bool],
    *,
    missing_msg: str = '记录不存在',
    forbidden_msg: str = '无权访问其他分公司的数据',
    skip_missing: bool = True,
):
    """
    统一处理批量删除前的逐条权限校验。

    WHY:
    - 批量接口最容易只校验“是否传了权限按钮”，却忘了逐条验证每条数据是不是本分公司的。
    - 把循环抽出来后，新模块只要提供 loader 和 checker 就能复用。
    """
    for row_id in parse_digit_ids(ids_text):
        record = await loader(row_id)
        if not record:
            if skip_missing:
                continue
            return scope_missing_response(missing_msg)
        if not checker(record):
            return scope_forbidden_response(forbidden_msg)
    return None
