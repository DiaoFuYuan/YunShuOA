"""
定时任务日志清理任务

⚠️ 2026-10-09 需求变更：原「用户 30 天未登录自动锁定、锁定满 30 天自动删除」功能已取消。
- 已移除对 sys_user / sys_admin_user_jk / sys_admin_user_sc 的全部锁定与删除逻辑，
  小程序端与后台账号都不会再因长期未登录被自动停用或删除。
- 本任务仅保留原有职责中的一项：清理 30 天前的定时任务日志 sys_job_log
  （30 秒级汇总重算任务每天产生约 5760 条日志，不清会无限增长）。
- invoke_target 仍为 module_task.user_cleanup_job.job，保持 sys_job 中已持久化的任务标识不变。
- 模块文件名沿用 user_cleanup_job 属历史原因，其职责现仅为日志清理。

每天 03:00 执行：删除 create_time 早于 30 天前的 sys_job_log 记录。
"""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete

from config.database import AsyncSessionLocal
from config.env import AppConfig
from module_admin.entity.do.sys_do.job_do import SysJobLog
from utils.log_util import logger

# 定时任务日志保留天数（30 秒级任务每天约 5760 条日志，需定期清理）
JOB_LOG_RETAIN_DAYS = 30


def _app_now() -> datetime:
    """按应用时区取当前时间（与库内写时间的时间口径保持一致）。"""
    return datetime.now(tz=ZoneInfo(AppConfig.app_timezone)).replace(tzinfo=None)


async def _run_job_log_cleanup(session) -> dict:
    """清理过期的定时任务日志，返回统计信息。

    :param session: 已绑定的 AsyncSession
    :return: dict {'cleaned_job_logs': int}
    """
    now = _app_now()
    job_log_threshold = now - timedelta(days=JOB_LOG_RETAIN_DAYS)
    job_log_result = await session.execute(
        delete(SysJobLog).where(SysJobLog.create_time < job_log_threshold)
    )
    cleaned_job_logs = job_log_result.rowcount if hasattr(job_log_result, "rowcount") else 0

    return {'cleaned_job_logs': cleaned_job_logs}


async def job(*args, **kwargs):
    """定时任务入口：每天执行一次，清理过期的定时任务日志。

    invoke_target: module_task.user_cleanup_job.job
    cron: 0 0 3 * * ?（每天凌晨 3 点）

    注：自 2026-10-09 起不再执行任何用户锁定 / 删除逻辑（该功能已取消）。
    """
    try:
        async with AsyncSessionLocal() as session:
            stats = await _run_job_log_cleanup(session)
            await session.commit()
        logger.info(f'定时任务日志清理完成：清理任务日志 {stats["cleaned_job_logs"]} 条')
    except Exception:
        logger.exception('定时任务日志清理任务执行失败')
        raise
