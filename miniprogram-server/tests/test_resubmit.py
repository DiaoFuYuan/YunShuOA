"""
"重新提交"接口测试（sc_ckxs / sc_qjgl 的 POST /{row_id}/resubmit）

场景：管理员在管理后台拒绝工单（work_order_status='已拒绝'，可能带退回原因）后，
小程序端调用 resubmit 重新开放工单：
- sc_ckxs：同一事务内还原关联 WiFi 点位 → 删除拒绝工单（小程序重新 POST）
- sc_qjgl（2026-11-25 起）：原单原地重提——不删记录，状态回退「待管理员审批」，
  清空 return_reason / reviewer_name，还原 WiFi 点位；小程序随后 PUT 覆盖新附件
- 仅限本人工单，且状态必须是"已拒绝/已驳回"
"""
import json
import os
import uuid
from datetime import datetime

import pytest

from app.core.database import BizBase, BizSessionLocal, biz_engine
from app.models.sc.sc_ckxs import ScCkxs
from app.models.sc.sc_file_cleanup import ScFileCleanupQueue
from app.models.sc.sc_qjgl import ScQjgl
from app.models.sc.sc_wifi import ScWifiData
from app.models.user import User
from app.routers.sc import sc_ckxs as ckxs_router
from app.routers.sc import sc_qjgl as qjgl_router
from app.services.sc import sc_file_cleanup
from app.services.sc.sc_ckxs.sc_ckxs_service import APP_IMGS_DIR, WCSB_IMGS_DIR
from app.services.sc.sc_qjgl.sc_qjgl_service import IMGS_DIR, VIDEO_DIR

# 使用 sys_AppData 中真实存在的用户手机号
PHONE_A = "13800000000"
PHONE_B = "13800000000"


@pytest.fixture(scope="module", autouse=True)
def _ensure_cleanup_queue_table():
    """确保清理队列表存在（应用启动时由 create_all 创建，测试直连 DB 时手动建表）"""
    BizBase.metadata.create_all(bind=biz_engine)


@pytest.fixture
def biz_session():
    db = BizSessionLocal()
    yield db
    db.close()


def _unique_no(prefix: str) -> str:
    return f"TEST_{prefix}_{uuid.uuid4().hex[:12]}"


def _create_test_file(dir_path: str, content: bytes = b"resubmit-test") -> str:
    """在真实存储目录下创建一个测试文件，返回文件名"""
    os.makedirs(dir_path, exist_ok=True)
    name = f"resubmit_test_{uuid.uuid4().hex}.bin"
    with open(os.path.join(dir_path, name), "wb") as fh:
        fh.write(content)
    return name


def _make_wifi(db) -> ScWifiData:
    """创建测试 WiFi 点位（task_status 默认'任务进行中'）"""
    row = ScWifiData(
        date=datetime.now().date(),
        city="遂宁市",
        district="船山区",
        service_center="测试服务中心",
        wifi_mac=f"AA:BB:CC:{uuid.uuid4().hex[:6].upper()}",
        wifi_operator="中国移动",
        task_status="任务进行中",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _make_ckxs(db, phone: str, wifi_data_id=None, status: str = "已拒绝") -> ScCkxs:
    row = ScCkxs(
        work_order_no=_unique_no("CKXS"),
        contact_phone="13800000000",
        contact_name="测试用户",
        work_order_status=status,
        submitter_phone=phone,
        wifi_data_id=wifi_data_id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _make_qjgl(db, phone: str, wifi_data_id=None, status: str = "已拒绝") -> ScQjgl:
    row = ScQjgl(
        work_order_no=_unique_no("QJGL"),
        local_number="13800000001",
        submitter_name="测试用户",
        submitter_phone=phone,
        work_order_status=status,
        wifi_data_id=wifi_data_id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _mark_wifi_approved(db, wifi_data_id: int) -> None:
    """模拟点位已被审核通过（已蓄水 + 完成时间），用于验证还原效果"""
    wifi = db.query(ScWifiData).filter(ScWifiData.id == wifi_data_id).first()
    wifi.task_status = "已蓄水"
    wifi.finished_at = datetime.now()
    db.commit()


# ──────────────────────────────── sc_ckxs ────────────────────────────────

def test_ckxs_resubmit_restores_wifi_and_deletes_record(biz_session):
    """成功：还原关联 WiFi 点位 + 删除拒绝工单，响应含点位ID/任务状态/删除记录ID"""
    wifi = _make_wifi(biz_session)
    _mark_wifi_approved(biz_session, wifi.id)
    record = _make_ckxs(biz_session, PHONE_A, wifi_data_id=wifi.id)

    try:
        result = ckxs_router.resubmit_item(
            row_id=record.id,
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )
        assert result == {
            "code": 200,
            "message": "工单已重新开放",
            "data": {
                "wifi_data_id": wifi.id,
                "task_status": "任务进行中",
                "deleted_record_id": record.id,
            },
        }
        # 工单已删除
        assert biz_session.get(ScCkxs, record.id) is None
        # WiFi 点位已还原
        wifi_row = biz_session.get(ScWifiData, wifi.id)
        assert wifi_row is not None
        assert wifi_row.task_status == "任务进行中"
        assert wifi_row.finished_at is None
    finally:
        biz_session.query(ScCkxs).filter(ScCkxs.id == record.id).delete()
        biz_session.query(ScWifiData).filter(ScWifiData.id == wifi.id).delete()
        biz_session.commit()


def test_ckxs_resubmit_without_wifi_data_id(biz_session):
    """无关联 WiFi 点位时也能正常删除拒绝工单"""
    record = _make_ckxs(biz_session, PHONE_A, wifi_data_id=None)
    try:
        result = ckxs_router.resubmit_item(
            row_id=record.id,
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )
        assert result["code"] == 200
        assert result["data"]["wifi_data_id"] is None
        assert biz_session.get(ScCkxs, record.id) is None
    finally:
        biz_session.query(ScCkxs).filter(ScCkxs.id == record.id).delete()
        biz_session.commit()


def test_ckxs_resubmit_rejects_non_rejected_status(biz_session):
    """非拒绝状态不可重新提交（400）"""
    record = _make_ckxs(biz_session, PHONE_A, status="待处理")
    try:
        with pytest.raises(Exception) as exc_info:
            ckxs_router.resubmit_item(
                row_id=record.id,
                db=biz_session,
                current_user=User(phone=PHONE_A),
            )
        assert exc_info.value.status_code == 400
        assert "不是退回状态" in exc_info.value.detail
    finally:
        biz_session.query(ScCkxs).filter(ScCkxs.id == record.id).delete()
        biz_session.commit()


def test_ckxs_resubmit_forbids_other_owner(biz_session):
    """他人提交的工单不可重新提交（403）"""
    record = _make_ckxs(biz_session, PHONE_B)
    try:
        with pytest.raises(Exception) as exc_info:
            ckxs_router.resubmit_item(
                row_id=record.id,
                db=biz_session,
                current_user=User(phone=PHONE_A),
            )
        assert exc_info.value.status_code == 403
        assert "无权操作" in exc_info.value.detail
    finally:
        biz_session.query(ScCkxs).filter(ScCkxs.id == record.id).delete()
        biz_session.commit()


def test_ckxs_resubmit_not_found(biz_session):
    """不存在的工单返回 404"""
    with pytest.raises(Exception) as exc_info:
        ckxs_router.resubmit_item(
            row_id=99999999,
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )
    assert exc_info.value.status_code == 404


# ──────────────────────────────── sc_qjgl ────────────────────────────────

def test_qjgl_resubmit_resets_status_in_place(biz_session):
    """成功：原单原地重提——保留记录/工单号，状态回退「待管理员审批」并还原 WiFi

    WHY (2026-11-25): 原实现删除被拒工单，由小程序重新 POST 新工单，
    工单号与 id 全变，管理端无法按同一工单追溯「拒绝 → 重提」历史。
    """
    wifi = _make_wifi(biz_session)
    record = _make_qjgl(biz_session, PHONE_A, wifi_data_id=wifi.id)
    record.return_reason = "照片不清晰，请重拍"
    record.reviewer_name = "胡芳"
    biz_session.commit()
    _mark_wifi_approved(biz_session, wifi.id)
    work_order_no = record.work_order_no

    try:
        result = qjgl_router.resubmit_item(
            row_id=record.id,
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )
        assert result["code"] == 200
        assert result["data"]["record_id"] == record.id
        assert result["data"]["work_order_no"] == work_order_no
        assert result["data"]["work_order_status"] == "待管理员审批"
        assert result["data"]["wifi_data_id"] == wifi.id
        assert result["data"]["task_status"] == "任务进行中"
        assert "deleted_record_id" not in result["data"]

        # 记录保留：id / 工单号不变，状态原地回退，退回原因与审核人清空
        row = biz_session.get(ScQjgl, record.id)
        assert row is not None
        assert row.work_order_no == work_order_no
        assert row.work_order_status == "待管理员审批"
        assert row.return_reason is None
        assert row.reviewer_name is None

        wifi_row = biz_session.get(ScWifiData, wifi.id)
        assert wifi_row is not None
        assert wifi_row.task_status == "任务进行中"
        assert wifi_row.finished_at is None
    finally:
        biz_session.query(ScQjgl).filter(ScQjgl.id == record.id).delete()
        biz_session.query(ScWifiData).filter(ScWifiData.id == wifi.id).delete()
        biz_session.commit()


def test_qjgl_resubmit_rejects_non_rejected_status(biz_session):
    """非拒绝状态不可重新提交（400）"""
    record = _make_qjgl(biz_session, PHONE_A, status="已蓄水")
    try:
        with pytest.raises(Exception) as exc_info:
            qjgl_router.resubmit_item(
                row_id=record.id,
                db=biz_session,
                current_user=User(phone=PHONE_A),
            )
        assert exc_info.value.status_code == 400
        assert "不是退回状态" in exc_info.value.detail
    finally:
        biz_session.query(ScQjgl).filter(ScQjgl.id == record.id).delete()
        biz_session.commit()


def test_qjgl_resubmit_forbids_other_owner(biz_session):
    """他人提交的工单不可重新提交（403）"""
    record = _make_qjgl(biz_session, PHONE_B)
    try:
        with pytest.raises(Exception) as exc_info:
            qjgl_router.resubmit_item(
                row_id=record.id,
                db=biz_session,
                current_user=User(phone=PHONE_A),
            )
        assert exc_info.value.status_code == 403
        assert "无权操作" in exc_info.value.detail
    finally:
        biz_session.query(ScQjgl).filter(ScQjgl.id == record.id).delete()
        biz_session.commit()


# ──────────────────────────────── 附件物理文件清理 ────────────────────────────────

def test_ckxs_resubmit_removes_attachment_files(biz_session):
    """成功：事务提交后删除 app_imgs 与问查算比单物理文件，清理队列行标记 done"""
    record = _make_ckxs(biz_session, PHONE_A, wifi_data_id=None)
    work_order_id = record.id
    app_name = _create_test_file(APP_IMGS_DIR)
    wcsb_name = _create_test_file(WCSB_IMGS_DIR)
    record.app_imgs_path = f"/sc_ckxs/files/app_imgs/{app_name}"
    record.inquiry_comparison_path = f"/sc_ckxs/files/wcsb_imgs/{wcsb_name}"
    biz_session.commit()

    app_file = os.path.join(APP_IMGS_DIR, app_name)
    wcsb_file = os.path.join(WCSB_IMGS_DIR, wcsb_name)
    try:
        result = ckxs_router.resubmit_item(
            row_id=work_order_id,
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )
        assert result["code"] == 200
        # 旧工单已删除，物理文件已删除
        assert biz_session.get(ScCkxs, work_order_id) is None
        assert not os.path.exists(app_file)
        assert not os.path.exists(wcsb_file)
        # 清理队列行全部标记 done
        rows = (
            biz_session.query(ScFileCleanupQueue)
            .filter(ScFileCleanupQueue.work_order_id == work_order_id)
            .all()
        )
        assert len(rows) == 2
        assert all(r.status == sc_file_cleanup.STATUS_DONE for r in rows)
    finally:
        for f in (app_file, wcsb_file):
            if os.path.exists(f):
                os.remove(f)
        biz_session.query(ScFileCleanupQueue).filter(
            ScFileCleanupQueue.work_order_id == work_order_id
        ).delete()
        biz_session.query(ScCkxs).filter(ScCkxs.id == work_order_id).delete()
        biz_session.commit()


def test_qjgl_update_cleans_replaced_attachments(biz_session):
    """PUT 覆盖附件：只删除「旧有新无」的旧文件，仍被引用的旧图必须保留

    WHY (2026-11-25): 重提改为原单更新后，小程序用 PUT 写新视频/照片，
    旧文件不再被引用；若不在 update 时登记清理会造成磁盘永久残留。
    """
    from app.schemas.sc.sc_qjgl import ScQjglUpdate

    record = _make_qjgl(biz_session, PHONE_A, wifi_data_id=None)
    work_order_id = record.id
    old_video = _create_test_file(VIDEO_DIR)
    keep_img = _create_test_file(IMGS_DIR)
    drop_img = _create_test_file(IMGS_DIR)
    record.video_path = f"/sc_qjgl/files/video/{old_video}"
    record.image_paths = json.dumps(
        [
            f"/sc_qjgl/files/imgs/{keep_img}",
            f"/sc_qjgl/files/imgs/{drop_img}",
        ],
        ensure_ascii=False,
    )
    biz_session.commit()

    new_video = _create_test_file(VIDEO_DIR)
    old_video_file = os.path.join(VIDEO_DIR, old_video)
    keep_img_file = os.path.join(IMGS_DIR, keep_img)
    drop_img_file = os.path.join(IMGS_DIR, drop_img)
    new_video_file = os.path.join(VIDEO_DIR, new_video)
    try:
        qjgl_router.update_item(
            row_id=work_order_id,
            data=ScQjglUpdate(
                video_path=f"/sc_qjgl/files/video/{new_video}",
                image_paths=json.dumps(
                    [f"/sc_qjgl/files/imgs/{keep_img}"], ensure_ascii=False
                ),
            ),
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )

        # 被替换的旧视频 / 被移除的旧图删除；仍被引用的旧图与新视频保留
        assert not os.path.exists(old_video_file)
        assert not os.path.exists(drop_img_file)
        assert os.path.exists(keep_img_file)
        assert os.path.exists(new_video_file)

        rows = (
            biz_session.query(ScFileCleanupQueue)
            .filter(ScFileCleanupQueue.work_order_id == work_order_id)
            .all()
        )
        assert len(rows) == 2
        assert all(r.status == sc_file_cleanup.STATUS_DONE for r in rows)
    finally:
        for f in (old_video_file, keep_img_file, drop_img_file, new_video_file):
            if os.path.exists(f):
                os.remove(f)
        biz_session.query(ScFileCleanupQueue).filter(
            ScFileCleanupQueue.work_order_id == work_order_id
        ).delete()
        biz_session.query(ScQjgl).filter(ScQjgl.id == work_order_id).delete()
        biz_session.commit()


def test_ckxs_resubmit_requeues_when_file_delete_fails(biz_session, monkeypatch):
    """文件删除失败：业务仍成功，文件保留，队列行 pending 并记录失败原因，重试后成功"""
    record = _make_ckxs(biz_session, PHONE_A, wifi_data_id=None)
    work_order_id = record.id
    app_name = _create_test_file(APP_IMGS_DIR)
    record.app_imgs_path = f"/sc_ckxs/files/app_imgs/{app_name}"
    biz_session.commit()

    app_file = os.path.join(APP_IMGS_DIR, app_name)
    real_remove = sc_file_cleanup._remove_file

    def flaky_remove(file_path):
        if file_path == app_file:
            raise OSError("simulated deletion failure")
        return real_remove(file_path)

    monkeypatch.setattr(sc_file_cleanup, "_remove_file", flaky_remove)
    try:
        result = ckxs_router.resubmit_item(
            row_id=work_order_id,
            db=biz_session,
            current_user=User(phone=PHONE_A),
        )
        # 删除文件失败不影响业务：工单已删除、响应成功
        assert result["code"] == 200
        assert biz_session.get(ScCkxs, work_order_id) is None
        # 文件仍在，队列行 pending 并记录了失败原因
        assert os.path.exists(app_file)
        row = (
            biz_session.query(ScFileCleanupQueue)
            .filter(ScFileCleanupQueue.work_order_id == work_order_id)
            .first()
        )
        assert row is not None
        assert row.status == sc_file_cleanup.STATUS_PENDING
        assert row.attempts == 1
        assert "simulated deletion failure" in row.last_error
        # 撤销故障注入，模拟后台补偿：重试成功 → 文件删除、状态 done
        monkeypatch.undo()
        sc_file_cleanup.process_cleanup_rows(biz_session, [row])
        biz_session.commit()
        assert not os.path.exists(app_file)
        assert row.status == sc_file_cleanup.STATUS_DONE
    finally:
        if os.path.exists(app_file):
            os.remove(app_file)
        biz_session.query(ScFileCleanupQueue).filter(
            ScFileCleanupQueue.work_order_id == work_order_id
        ).delete()
        biz_session.query(ScCkxs).filter(ScCkxs.id == work_order_id).delete()
        biz_session.commit()


def test_ckxs_resubmit_no_cleanup_when_validation_fails(biz_session):
    """业务校验失败（非退回状态）：不登记清理任务、不删除物理文件，杜绝提交前误删"""
    record = _make_ckxs(biz_session, PHONE_A, status="待处理")
    work_order_id = record.id
    app_name = _create_test_file(APP_IMGS_DIR)
    record.app_imgs_path = f"/sc_ckxs/files/app_imgs/{app_name}"
    biz_session.commit()

    app_file = os.path.join(APP_IMGS_DIR, app_name)
    try:
        with pytest.raises(Exception) as exc_info:
            ckxs_router.resubmit_item(
                row_id=work_order_id,
                db=biz_session,
                current_user=User(phone=PHONE_A),
            )
        assert exc_info.value.status_code == 400
        # 文件未被删除，也未产生清理队列行
        assert os.path.exists(app_file)
        count = (
            biz_session.query(ScFileCleanupQueue)
            .filter(ScFileCleanupQueue.work_order_id == work_order_id)
            .count()
        )
        assert count == 0
    finally:
        if os.path.exists(app_file):
            os.remove(app_file)
        biz_session.query(ScFileCleanupQueue).filter(
            ScFileCleanupQueue.work_order_id == work_order_id
        ).delete()
        biz_session.query(ScCkxs).filter(ScCkxs.id == work_order_id).delete()
        biz_session.commit()


def test_ckxs_delete_removes_attachment_files(biz_session):
    """管理端删除接口：事务提交后删除附件物理文件，队列行标记 done"""
    from app.services.sc.sc_ckxs.sc_ckxs_service import delete_sc_ckxs

    record = _make_ckxs(biz_session, PHONE_A, wifi_data_id=None)
    work_order_id = record.id
    app_name = _create_test_file(APP_IMGS_DIR)
    record.app_imgs_path = f"/sc_ckxs/files/app_imgs/{app_name}"
    biz_session.commit()

    app_file = os.path.join(APP_IMGS_DIR, app_name)
    try:
        assert delete_sc_ckxs(biz_session, work_order_id) is True
        assert biz_session.get(ScCkxs, work_order_id) is None
        assert not os.path.exists(app_file)
        rows = (
            biz_session.query(ScFileCleanupQueue)
            .filter(ScFileCleanupQueue.work_order_id == work_order_id)
            .all()
        )
        assert len(rows) == 1
        assert rows[0].status == sc_file_cleanup.STATUS_DONE
    finally:
        if os.path.exists(app_file):
            os.remove(app_file)
        biz_session.query(ScFileCleanupQueue).filter(
            ScFileCleanupQueue.work_order_id == work_order_id
        ).delete()
        biz_session.query(ScCkxs).filter(ScCkxs.id == work_order_id).delete()
        biz_session.commit()


def test_qjgl_delete_removes_json_image_paths_and_video(biz_session):
    """管理端删除接口：video_path 与 image_paths JSON 数组逐张解析删除"""
    from app.services.sc.sc_qjgl.sc_qjgl_service import delete_sc_qjgl

    record = _make_qjgl(biz_session, PHONE_A, wifi_data_id=None)
    work_order_id = record.id
    video_name = _create_test_file(VIDEO_DIR)
    img_name = _create_test_file(IMGS_DIR)
    record.video_path = f"/sc_qjgl/files/video/{video_name}"
    record.image_paths = json.dumps(
        [f"/sc_qjgl/files/imgs/{img_name}"], ensure_ascii=False
    )
    biz_session.commit()

    video_file = os.path.join(VIDEO_DIR, video_name)
    img_file = os.path.join(IMGS_DIR, img_name)
    try:
        assert delete_sc_qjgl(biz_session, work_order_id) is True
        assert biz_session.get(ScQjgl, work_order_id) is None
        assert not os.path.exists(video_file)
        assert not os.path.exists(img_file)
        rows = (
            biz_session.query(ScFileCleanupQueue)
            .filter(ScFileCleanupQueue.work_order_id == work_order_id)
            .all()
        )
        assert len(rows) == 2
        assert all(r.status == sc_file_cleanup.STATUS_DONE for r in rows)
    finally:
        for f in (video_file, img_file):
            if os.path.exists(f):
                os.remove(f)
        biz_session.query(ScFileCleanupQueue).filter(
            ScFileCleanupQueue.work_order_id == work_order_id
        ).delete()
        biz_session.query(ScQjgl).filter(ScQjgl.id == work_order_id).delete()
        biz_session.commit()
