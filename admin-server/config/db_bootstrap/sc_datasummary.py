"""
运营数据汇总（sc_datasummary_yw）启动引导种子

- ensure_sc_datasummary_dirty_seed：幂等创建脏标记表单行（id=1）
- ensure_datasummary_recalc_job：幂等 upsert sys_job 定时任务记录，
  仿 users.py::ensure_user_cleanup_job 的惯例（sys_job 是调度器唯一事实源，
  每次启动按 invoke_target 对齐 name/cron 配置）
"""
from datetime import datetime

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from module_admin.entity.do.sys_do.job_do import SysJob
# 注册脏标记表模型到 Base.metadata（启动 create_all 自动建表）
from module_admin.entity.do.sc_do.sc_datasummary_dirty_do import ScDatasummaryDirty  # noqa: F401
from utils.log_util import logger

DATASUMMARY_RECALC_JOB_TARGET = 'module_task.datasummary_recalc_job.job'
DATASUMMARY_RECALC_JOB_NAME = '运营数据汇总重算'
DATASUMMARY_RECALC_CRON = '0/30 * * * * ?'

DIRTY_ROW_SEED_SQL = text(
    "INSERT INTO biz_CoreData.sc_datasummary_dirty (id, dirty_seq, last_processed_seq) "
    "VALUES (1, 0, 0) "
    "ON DUPLICATE KEY UPDATE id = id"
)


async def ensure_sc_datasummary_dirty_seed(session: AsyncSession):
    """幂等创建 sc_datasummary_dirty 单行（id=1）；表本身由 Base.metadata.create_all 建。"""
    await session.execute(DIRTY_ROW_SEED_SQL)


async def ensure_datasummary_recalc_job(session: AsyncSession):
    """幂等插入运营数据汇总重算定时任务记录到 sys_job 表。"""
    existing = (
        (
            await session.execute(
                select(SysJob).where(
                    SysJob.invoke_target == DATASUMMARY_RECALC_JOB_TARGET,
                ).limit(1)
            )
        )
        .scalars()
        .first()
    )
    if existing:
        updated = False
        if existing.job_name != DATASUMMARY_RECALC_JOB_NAME:
            existing.job_name = DATASUMMARY_RECALC_JOB_NAME
            updated = True
        if existing.cron_expression != DATASUMMARY_RECALC_CRON:
            existing.cron_expression = DATASUMMARY_RECALC_CRON
            updated = True
        if updated:
            existing.update_time = datetime.now()
            logger.info('运营数据汇总重算任务已更新')
    else:
        session.add(
            SysJob(
                job_name=DATASUMMARY_RECALC_JOB_NAME,
                job_group='DEFAULT',
                job_executor='default',
                invoke_target=DATASUMMARY_RECALC_JOB_TARGET,
                job_args='',
                job_kwargs='',
                cron_expression=DATASUMMARY_RECALC_CRON,
                misfire_policy='3',
                concurrent='1',
                status='0',
                create_by='admin',
                create_time=datetime.now(),
                update_time=datetime.now(),
                remark='每30秒按脏标记重算sc_datasummary_yw运营数据汇总',
            )
        )
        logger.info('运营数据汇总重算任务已创建')
