"""
运营数据汇总重算任务（sc_datasummary_yw 物化表后台刷新）

每 30 秒执行一次（sys_job cron: 0/30 * * * * ?）：
1. 读取 biz_CoreData.sc_datasummary_dirty（单行序号表）：
   - dirty_seq != last_processed_seq → 有未处理的业务写入，需要重算
   - last_recalc_at 为空或距今超过 10 分钟 → 兜底强制重算（防漏标记自愈）
2. 重算在单事务内 DELETE + INSERT 完成；未提交前其他连接只能看到旧数据，
   读接口不会命中空表。
3. 重算完成后按"重算前读到的 dirty_seq"条件确认：
   UPDATE ... SET last_processed_seq = :seq WHERE dirty_seq = :seq
   重算期间若有新写入，dirty_seq 已自增，确认失败 → 下个 tick 再算，不丢更新。

口径与 data/db_migration/2026-09-09_create_sc_datasummary_yw.sql 完全一致：
派单=tasklist.point_coords 点位去重；A/B=wifi_operator 电信/联通；
质差=grid_id 含 'C端差'（C端差/CH端均差算，仅H端差不算）；
已打卡=task_progress_detail JSON key 去重；
蓄水/弃降/现场办结=对应表按 wifi_data_id 去重（空 wifi_data_id 无法挂区县，不计入）。

Dash 异步引擎默认库是 sys_AppData，业务表 SQL 必须带 biz_CoreData 库名前缀。
"""
from datetime import timedelta

from sqlalchemy import text

from config.database import AsyncSessionLocal
from utils.log_util import logger
from utils.sc_visit_time_util import now_visit_time

# 距上次成功重算超过该时长则强制重算（兜底自愈）
FORCE_RECALC_INTERVAL = timedelta(minutes=10)

# ── 物化表全量重算：先清空再聚合插入 ──
# 区县级：sc_datasummary_yw（5 区县 + '全市' ROLLUP 汇总行）
RECALC_DELETE_SQL = text("DELETE FROM biz_CoreData.sc_datasummary_yw")

RECALC_INSERT_SQL = text(
    """
    INSERT INTO biz_CoreData.sc_datasummary_yw
      (district, dispatch_count, dispatch_a_count, dispatch_a_poor_count,
       dispatch_b_count, dispatch_b_poor_count, checkin_count,
       storage_count, abandon_count, onsite_done_count)
    SELECT * FROM (
    SELECT
      COALESCE(d.district, '全市')                     AS district,
      COALESCE(SUM(dd.dispatch_count), 0)              AS dispatch_count,
      COALESCE(SUM(dd.dispatch_a_count), 0)            AS dispatch_a_count,
      COALESCE(SUM(dd.dispatch_a_poor_count), 0)       AS dispatch_a_poor_count,
      COALESCE(SUM(dd.dispatch_b_count), 0)            AS dispatch_b_count,
      COALESCE(SUM(dd.dispatch_b_poor_count), 0)       AS dispatch_b_poor_count,
      COALESCE(SUM(c.checkin_count), 0)                AS checkin_count,
      COALESCE(SUM(s.storage_count), 0)                AS storage_count,
      COALESCE(SUM(a.abandon_count), 0)                AS abandon_count,
      COALESCE(SUM(o.onsite_done_count), 0)            AS onsite_done_count
    FROM (
      SELECT DISTINCT district
      FROM biz_CoreData.sc_wifi_data
    ) d
    LEFT JOIN (
      SELECT
        w.district,
        COUNT(*)                                          AS dispatch_count,
        SUM(w.wifi_operator = '电信')                     AS dispatch_a_count,
        SUM(w.wifi_operator = '电信' AND w.grid_id LIKE '%C端差%') AS dispatch_a_poor_count,
        SUM(w.wifi_operator = '联通')                     AS dispatch_b_count,
        SUM(w.wifi_operator = '联通' AND w.grid_id LIKE '%C端差%') AS dispatch_b_poor_count
      FROM (
        SELECT DISTINCT j.id AS wifi_data_id, j.lat, j.lng
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(t.point_coords, '$[*]'
                        COLUMNS (id BIGINT PATH '$.id',
                                 lat DOUBLE PATH '$.lat',
                                 lng DOUBLE PATH '$.lng')) j
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
        AND (p.lat IS NULL OR p.lng IS NULL
             OR (ABS(w.latitude - p.lat) <= 0.0015
                 AND ABS(w.longitude - p.lng) <= 0.0015))
      GROUP BY w.district
    ) dd ON dd.district = d.district
    LEFT JOIN (
      SELECT w.district, COUNT(*) AS checkin_count
      FROM (
        SELECT DISTINCT CAST(jk.pid AS UNSIGNED) AS wifi_data_id
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(JSON_KEYS(t.task_progress_detail), '$[*]'
                        COLUMNS (pid VARCHAR(50) PATH '$')) jk
        WHERE t.task_progress_detail IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district
    ) c ON c.district = d.district
    LEFT JOIN (
      SELECT w.district, COUNT(*) AS storage_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_ckxs
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district
    ) s ON s.district = d.district
    LEFT JOIN (
      SELECT w.district, COUNT(*) AS abandon_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_qjgl
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district
    ) a ON a.district = d.district
    LEFT JOIN (
      SELECT w.district, COUNT(*) AS onsite_done_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_xcbj
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district
    ) o ON o.district = d.district
    GROUP BY d.district WITH ROLLUP
    ) agg
    ORDER BY (agg.district = '全市'), FIELD(agg.district, '射洪县', '安居区', '大英县', '船山区', '蓬溪县')
    """
)

# 服务中心/自然村级：sc_service_village_datasummary_yw（区县 + 服务中心 + 自然村ID 维度）
RECALC_SERVICE_DELETE_SQL = text("DELETE FROM biz_CoreData.sc_service_village_datasummary_yw")

RECALC_SERVICE_INSERT_SQL = text(
    """
    INSERT INTO biz_CoreData.sc_service_village_datasummary_yw
      (district, service_center, village_id,
       dispatch_count, dispatch_a_count, dispatch_a_poor_count,
       dispatch_b_count, dispatch_b_poor_count, checkin_count,
       storage_count, abandon_count, onsite_done_count)
    SELECT
      d.district,
      d.service_center,
      d.village_id,
      COALESCE(dd.dispatch_count, 0)        AS dispatch_count,
      COALESCE(dd.dispatch_a_count, 0)      AS dispatch_a_count,
      COALESCE(dd.dispatch_a_poor_count, 0) AS dispatch_a_poor_count,
      COALESCE(dd.dispatch_b_count, 0)      AS dispatch_b_count,
      COALESCE(dd.dispatch_b_poor_count, 0) AS dispatch_b_poor_count,
      COALESCE(c.checkin_count, 0)          AS checkin_count,
      COALESCE(s.storage_count, 0)          AS storage_count,
      COALESCE(a.abandon_count, 0)          AS abandon_count,
      COALESCE(o.onsite_done_count, 0)      AS onsite_done_count
    FROM (
      SELECT DISTINCT district, service_center, village_id
      FROM biz_CoreData.sc_wifi_data
    ) d
    LEFT JOIN (
      SELECT
        w.district, w.service_center, w.village_id,
        COUNT(*)                                          AS dispatch_count,
        SUM(w.wifi_operator = '电信')                     AS dispatch_a_count,
        SUM(w.wifi_operator = '电信' AND w.grid_id LIKE '%C端差%') AS dispatch_a_poor_count,
        SUM(w.wifi_operator = '联通')                     AS dispatch_b_count,
        SUM(w.wifi_operator = '联通' AND w.grid_id LIKE '%C端差%') AS dispatch_b_poor_count
      FROM (
        SELECT DISTINCT j.id AS wifi_data_id, j.lat, j.lng
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(t.point_coords, '$[*]'
                        COLUMNS (id BIGINT PATH '$.id',
                                 lat DOUBLE PATH '$.lat',
                                 lng DOUBLE PATH '$.lng')) j
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
        AND (p.lat IS NULL OR p.lng IS NULL
             OR (ABS(w.latitude - p.lat) <= 0.0015
                 AND ABS(w.longitude - p.lng) <= 0.0015))
      GROUP BY w.district, w.service_center, w.village_id
    ) dd ON dd.district = d.district AND dd.service_center = d.service_center AND dd.village_id = d.village_id
    LEFT JOIN (
      SELECT w.district, w.service_center, w.village_id, COUNT(*) AS checkin_count
      FROM (
        SELECT DISTINCT CAST(jk.pid AS UNSIGNED) AS wifi_data_id
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(JSON_KEYS(t.task_progress_detail), '$[*]'
                        COLUMNS (pid VARCHAR(50) PATH '$')) jk
        WHERE t.task_progress_detail IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center, w.village_id
    ) c ON c.district = d.district AND c.service_center = d.service_center AND c.village_id = d.village_id
    LEFT JOIN (
      SELECT w.district, w.service_center, w.village_id, COUNT(*) AS storage_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_ckxs
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center, w.village_id
    ) s ON s.district = d.district AND s.service_center = d.service_center AND s.village_id = d.village_id
    LEFT JOIN (
      SELECT w.district, w.service_center, w.village_id, COUNT(*) AS abandon_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_qjgl
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center, w.village_id
    ) a ON a.district = d.district AND a.service_center = d.service_center AND a.village_id = d.village_id
    LEFT JOIN (
      SELECT w.district, w.service_center, w.village_id, COUNT(*) AS onsite_done_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_xcbj
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center, w.village_id
    ) o ON o.district = d.district AND o.service_center = d.service_center AND o.village_id = d.village_id
    ORDER BY
      FIELD(d.district, '射洪县', '安居区', '大英县', '船山区', '蓬溪县'),
      d.service_center,
      d.village_id
    """
)

# 服务中心级：sc_service_datasummary_yw（区县 + 服务中心 维度，8 指标无派单总量）
RECALC_SC_DELETE_SQL = text("DELETE FROM biz_CoreData.sc_service_datasummary_yw")

RECALC_SC_INSERT_SQL = text(
    """
    INSERT INTO biz_CoreData.sc_service_datasummary_yw
      (district, service_center, dispatch_count,
       dispatch_a_count, dispatch_a_poor_count,
       dispatch_b_count, dispatch_b_poor_count, checkin_count,
       storage_count, abandon_count, onsite_done_count)
    SELECT
      d.district,
      d.service_center,
      COALESCE(dd.dispatch_count, 0)         AS dispatch_count,
      COALESCE(dd.dispatch_a_count, 0)      AS dispatch_a_count,
      COALESCE(dd.dispatch_a_poor_count, 0) AS dispatch_a_poor_count,
      COALESCE(dd.dispatch_b_count, 0)      AS dispatch_b_count,
      COALESCE(dd.dispatch_b_poor_count, 0) AS dispatch_b_poor_count,
      COALESCE(c.checkin_count, 0)          AS checkin_count,
      COALESCE(s.storage_count, 0)          AS storage_count,
      COALESCE(a.abandon_count, 0)          AS abandon_count,
      COALESCE(o.onsite_done_count, 0)      AS onsite_done_count
    FROM (
      SELECT DISTINCT district, service_center
      FROM biz_CoreData.sc_wifi_data
    ) d
    LEFT JOIN (
      SELECT
        w.district, w.service_center,
        COUNT(*)                                          AS dispatch_count,
        SUM(w.wifi_operator = '电信')                     AS dispatch_a_count,
        SUM(w.wifi_operator = '电信' AND w.grid_id LIKE '%C端差%') AS dispatch_a_poor_count,
        SUM(w.wifi_operator = '联通')                     AS dispatch_b_count,
        SUM(w.wifi_operator = '联通' AND w.grid_id LIKE '%C端差%') AS dispatch_b_poor_count
      FROM (
        SELECT DISTINCT j.id AS wifi_data_id, j.lat, j.lng
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(t.point_coords, '$[*]'
                        COLUMNS (id BIGINT PATH '$.id',
                                 lat DOUBLE PATH '$.lat',
                                 lng DOUBLE PATH '$.lng')) j
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
        AND (p.lat IS NULL OR p.lng IS NULL
             OR (ABS(w.latitude - p.lat) <= 0.0015
                 AND ABS(w.longitude - p.lng) <= 0.0015))
      GROUP BY w.district, w.service_center
    ) dd ON dd.district = d.district AND dd.service_center = d.service_center
    LEFT JOIN (
      SELECT w.district, w.service_center, COUNT(*) AS checkin_count
      FROM (
        SELECT DISTINCT CAST(jk.pid AS UNSIGNED) AS wifi_data_id
        FROM biz_CoreData.sc_wifi_tasklist t
        JOIN JSON_TABLE(JSON_KEYS(t.task_progress_detail), '$[*]'
                        COLUMNS (pid VARCHAR(50) PATH '$')) jk
        WHERE t.task_progress_detail IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center
    ) c ON c.district = d.district AND c.service_center = d.service_center
    LEFT JOIN (
      SELECT w.district, w.service_center, COUNT(*) AS storage_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_ckxs
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center
    ) s ON s.district = d.district AND s.service_center = d.service_center
    LEFT JOIN (
      SELECT w.district, w.service_center, COUNT(*) AS abandon_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_qjgl
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center
    ) a ON a.district = d.district AND a.service_center = d.service_center
    LEFT JOIN (
      SELECT w.district, w.service_center, COUNT(*) AS onsite_done_count
      FROM (
        SELECT DISTINCT wifi_data_id
        FROM biz_CoreData.sc_xcbj
        WHERE wifi_data_id IS NOT NULL
      ) p
      JOIN biz_CoreData.sc_wifi_data w ON w.id = p.wifi_data_id
      GROUP BY w.district, w.service_center
    ) o ON o.district = d.district AND o.service_center = d.service_center
    ORDER BY
      FIELD(d.district, '射洪县', '安居区', '大英县', '船山区', '蓬溪县'),
      d.service_center
    """
)

READ_DIRTY_STATE_SQL = text(
    "SELECT dirty_seq, last_processed_seq, last_recalc_at "
    "FROM biz_CoreData.sc_datasummary_dirty WHERE id = 1"
)

CONFIRM_RECALC_SQL = text(
    "UPDATE biz_CoreData.sc_datasummary_dirty "
    "SET last_processed_seq = :seq, last_recalc_at = :now "
    "WHERE id = 1 AND dirty_seq = :seq"
)

SEED_DIRTY_ROW_SQL = text(
    "INSERT INTO biz_CoreData.sc_datasummary_dirty (id, dirty_seq, last_processed_seq, last_recalc_at) "
    "VALUES (1, 0, 0, :now) "
    "ON DUPLICATE KEY UPDATE id = id"
)


async def _read_dirty_state(session):
    """读取脏标记行状态；行不存在返回 None（视为需要重算）。"""
    row = (await session.execute(READ_DIRTY_STATE_SQL)).first()
    if row is None:
        return None
    return {
        "dirty_seq": row[0],
        "last_processed_seq": row[1],
        "last_recalc_at": row[2],
    }


def _need_recalc(state) -> bool:
    """判断是否需要重算：序号不一致，或距上次成功重算超过兜底间隔。"""
    if state is None:
        return True
    if state["dirty_seq"] != state["last_processed_seq"]:
        return True
    last_recalc_at = state["last_recalc_at"]
    if last_recalc_at is None:
        return True
    return now_visit_time() - last_recalc_at > FORCE_RECALC_INTERVAL


async def _recalc_summary(session) -> dict:
    """单事务内清空并重算三张物化表，返回各自写入行数。"""
    await session.execute(RECALC_DELETE_SQL)
    district_result = await session.execute(RECALC_INSERT_SQL)
    await session.execute(RECALC_SERVICE_DELETE_SQL)
    service_result = await session.execute(RECALC_SERVICE_INSERT_SQL)
    await session.execute(RECALC_SC_DELETE_SQL)
    sc_result = await session.execute(RECALC_SC_INSERT_SQL)
    return {
        "district_rows": district_result.rowcount if hasattr(district_result, "rowcount") else -1,
        "service_rows": service_result.rowcount if hasattr(service_result, "rowcount") else -1,
        "sc_rows": sc_result.rowcount if hasattr(sc_result, "rowcount") else -1,
    }


async def _run_once(session) -> dict:
    """单次执行：按需重算并条件确认序号，返回本次执行统计。"""
    state = await _read_dirty_state(session)
    if not _need_recalc(state):
        return {"recalculated": False}

    now = now_visit_time()
    recalc_stats = await _recalc_summary(session)

    # 条件确认：仅在 dirty_seq 未变时推进 last_processed_seq；
    # 重算期间的新写入会使序号前移，确认失败由下个 tick 再算。
    seq = state["dirty_seq"] if state is not None else 0
    confirm_result = await session.execute(CONFIRM_RECALC_SQL, {"seq": seq, "now": now})
    if confirm_result.rowcount == 0:
        # 行可能不存在（首次运行）：补种标记行（不覆盖已有序号）
        await session.execute(SEED_DIRTY_ROW_SQL, {"now": now})

    return {"recalculated": True, **recalc_stats, "confirmed": confirm_result.rowcount > 0}


async def job(*args, **kwargs):
    """定时任务入口：每 30 秒执行一次，重算运营数据汇总物化表。

    invoke_target: module_task.datasummary_recalc_job.job
    cron: 0/30 * * * * ?
    """
    try:
        async with AsyncSessionLocal() as session:
            stats = await _run_once(session)
            await session.commit()
        if stats.get("recalculated"):
            logger.info(
                "运营数据汇总重算完成：区县级{}行、自然村级{}行、服务中心级{}行，序号确认{}",
                stats.get("district_rows"), stats.get("service_rows"), stats.get("sc_rows"),
                "成功" if stats.get("confirmed") else "失败(下个tick再算)",
            )
    except Exception:
        logger.exception("运营数据汇总重算任务执行失败")
        raise
