"""
sc_ckxs 提交时 branch_name 自动回填测试（对照 sc_qjgl 的行为）

约定：
- 后端根据鉴权用户的 submitter_phone 反查 sys_user + sys_dept 得到 dept_full_name 写入 branch_name
- 前端显式传入的 branch_name 优先级更高（不覆盖）
- 修改 submitter_phone 时重新解析 branch_name
"""
import uuid

import pytest

from app.core.database import BizSessionLocal
from app.models.sc.sc_ckxs import ScCkxs
from app.models.user import User
from app.routers.sc import sc_ckxs as ckxs_router
from app.schemas.sc.sc_ckxs import ScCkxsCreate, ScCkxsUpdate

# 使用 sys_AppData 中真实存在的用户
PHONE_A = "13800000000"  # 杨国栋 → 射洪分公司 / 市场部 / 沱牌服务中心
DEPT_A = "遂宁分公司 / 射洪分公司 / 市场部 / 沱牌服务中心"
PHONE_B = "13800000000"  # 凌兵 → 射洪分公司 / 市场部 / 大榆服务中心
DEPT_B = "遂宁分公司 / 射洪分公司 / 市场部 / 大榆服务中心"


@pytest.fixture
def biz_session():
    db = BizSessionLocal()
    yield db
    db.close()


def _unique_work_order_no() -> str:
    return f"TEST_CKXS_{uuid.uuid4().hex[:12]}"


def _cleanup_row(db, row_id: int):
    row = db.get(ScCkxs, row_id)
    if row is not None:
        db.delete(row)
        db.commit()


def test_create_item_resolves_branch_name_from_submitter_phone(biz_session):
    """新增记录：submitter_phone 由后端按登录用户填充，branch_name 应自动反查回填"""
    user = User(phone=PHONE_A, real_name="测试用户")
    payload = ScCkxsCreate(
        work_order_no=_unique_work_order_no(),
        contact_phone="13800000000",
    )
    result = ckxs_router.create_item(data=payload, db=biz_session, current_user=user)
    row_id = result["id"]
    try:
        db_row = biz_session.get(ScCkxs, row_id)
        assert db_row is not None
        assert db_row.submitter_phone == PHONE_A
        assert db_row.branch_name == DEPT_A
    finally:
        _cleanup_row(biz_session, row_id)


def test_create_item_keeps_explicit_branch_name(biz_session):
    """新增记录：前端显式传入 branch_name 时不覆盖"""
    user = User(phone=PHONE_A, real_name="测试用户")
    payload = ScCkxsCreate(
        work_order_no=_unique_work_order_no(),
        contact_phone="13800000000",
        branch_name="手动指定分公司",
    )
    result = ckxs_router.create_item(data=payload, db=biz_session, current_user=user)
    row_id = result["id"]
    try:
        db_row = biz_session.get(ScCkxs, row_id)
        assert db_row.branch_name == "手动指定分公司"
    finally:
        _cleanup_row(biz_session, row_id)


def test_update_item_re_resolves_branch_name_when_submitter_phone_changes(biz_session):
    """修改记录：submitter_phone 变更且未显式传 branch_name 时，重新反查回填"""
    user = User(phone=PHONE_A, real_name="测试用户")
    payload = ScCkxsCreate(
        work_order_no=_unique_work_order_no(),
        contact_phone="13800000000",
    )
    result = ckxs_router.create_item(data=payload, db=biz_session, current_user=user)
    row_id = result["id"]
    try:
        updated = ckxs_router.update_item(
            row_id,
            ScCkxsUpdate(submitter_phone=PHONE_B),
            biz_session,
            user,
        )
        db_row = biz_session.get(ScCkxs, row_id)
        assert updated.submitter_phone == PHONE_B
        assert db_row.branch_name == DEPT_B
    finally:
        _cleanup_row(biz_session, row_id)
