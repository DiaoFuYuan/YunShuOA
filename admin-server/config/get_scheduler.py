import importlib
import json
import os
from apscheduler.events import EVENT_ALL
from apscheduler.executors.asyncio import AsyncIOExecutor
from apscheduler.executors.pool import ProcessPoolExecutor
from apscheduler.jobstores.memory import MemoryJobStore
from apscheduler.jobstores.redis import RedisJobStore
from apscheduler.jobstores.sqlalchemy import SQLAlchemyJobStore
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from asyncio import iscoroutinefunction
from datetime import datetime, timedelta
from sqlalchemy.engine import create_engine
from sqlalchemy.orm import sessionmaker
from typing import Union
from config.database import AsyncSessionLocal, SHARED_DATABASE_NAME, quote_plus
from config.env import DataBaseConfig, RedisConfig
from module_admin.dao.sys_dao.job_dao import JobDao
from module_admin.entity.vo.sys_vo.job_vo import JobLogModel, JobModel
from module_admin.service.sys_service.job_log_service import JobLogService
from utils.log_util import logger
import module_task  # noqa: F401


ALLOWED_JOB_MODULES = {'module_task'}


def _safe_import_function(invoke_target: str):
    """
    安全地从字符串路径导入函数，仅允许白名单模块。
    替代不安全的 eval()，防范远程代码执行攻击。
    """
    parts = invoke_target.rsplit('.', 1)
    if len(parts) != 2:
        raise ImportError(f'Invalid invoke_target format: {invoke_target}')
    module_path, func_name = parts
    top_module = module_path.split('.')[0]
    if top_module not in ALLOWED_JOB_MODULES:
        raise ImportError(f'Module "{top_module}" is not in the allowed job modules')
    module = importlib.import_module(module_path)
    func = getattr(module, func_name)
    if not callable(func):
        raise TypeError(f'{invoke_target} is not callable')
    return func


# 重写Cron定时
class MyCronTrigger(CronTrigger):
    @classmethod
    def from_crontab(cls, expr: str, timezone=None):
        values = expr.split()
        if len(values) != 6 and len(values) != 7:
            raise ValueError('Wrong number of fields; got {}, expected 6 or 7'.format(len(values)))

        second = values[0]
        minute = values[1]
        hour = values[2]
        if '?' in values[3]:
            day = None
        elif 'L' in values[5]:
            day = f'last {values[5].replace("L", "")}'
        elif 'W' in values[3]:
            day = cls.__find_recent_workday(int(values[3].split('W')[0]))
        else:
            day = values[3].replace('L', 'last')
        month = values[4]
        if '?' in values[5] or 'L' in values[5]:
            week = None
        elif '#' in values[5]:
            week = int(values[5].split('#')[1])
        else:
            week = values[5]
        if '#' in values[5]:
            day_of_week = int(values[5].split('#')[0]) - 1
        else:
            day_of_week = None
        year = values[6] if len(values) == 7 else None
        return cls(
            second=second,
            minute=minute,
            hour=hour,
            day=day,
            month=month,
            week=week,
            day_of_week=day_of_week,
            year=year,
            timezone=timezone,
        )

    @classmethod
    def __find_recent_workday(cls, day: int):
        now = datetime.now()
        date = datetime(now.year, now.month, day)
        if date.weekday() < 5:
            return date.day
        else:
            diff = 1
            while True:
                previous_day = date - timedelta(days=diff)
                if previous_day.weekday() < 5:
                    return previous_day.day
                else:
                    diff += 1


SQLALCHEMY_DATABASE_URL = (
    f'mysql+pymysql://{DataBaseConfig.db_username}:{quote_plus(DataBaseConfig.db_password)}@'
    f'{DataBaseConfig.db_host}:{DataBaseConfig.db_port}/{SHARED_DATABASE_NAME}'
)
if DataBaseConfig.db_type == 'postgresql':
    SQLALCHEMY_DATABASE_URL = (
        f'postgresql+psycopg2://{DataBaseConfig.db_username}:{quote_plus(DataBaseConfig.db_password)}@'
        f'{DataBaseConfig.db_host}:{DataBaseConfig.db_port}/{SHARED_DATABASE_NAME}'
    )
elif DataBaseConfig.db_type == 'sqlite':
    SQLALCHEMY_DATABASE_URL = f'sqlite:///{DataBaseConfig.db_file_path}'

if DataBaseConfig.db_type == 'sqlite':
    engine = create_engine(
        SQLALCHEMY_DATABASE_URL,
        echo=DataBaseConfig.db_echo,
    )
else:
    engine = create_engine(
        SQLALCHEMY_DATABASE_URL,
        echo=DataBaseConfig.db_echo,
        max_overflow=DataBaseConfig.db_max_overflow,
        pool_size=DataBaseConfig.db_pool_size,
        pool_recycle=DataBaseConfig.db_pool_recycle,
        pool_timeout=DataBaseConfig.db_pool_timeout,
    )
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
job_stores = {
    'default': MemoryJobStore(),
    'DEFAULT': MemoryJobStore(),  # 兼容数据库中可能存在的 DEFAULT 大写别名
    'sqlalchemy': SQLAlchemyJobStore(url=SQLALCHEMY_DATABASE_URL, engine=engine, tablename='sys_apscheduler_jobs'),
    'redis': RedisJobStore(
        **dict(
            host=RedisConfig.redis_host,
            port=RedisConfig.redis_port,
            username=RedisConfig.redis_username,
            password=RedisConfig.redis_password,
            db=RedisConfig.redis_database,
        )
    ),
}
executors = {'default': AsyncIOExecutor(), 'processpool': ProcessPoolExecutor(5)}
job_defaults = {'coalesce': False, 'max_instance': 1}
scheduler = AsyncIOScheduler()
scheduler.configure(jobstores=job_stores, executors=executors, job_defaults=job_defaults)


# ═══════════════════════════════════════════════════════════════════════════
# 多进程互斥：只允许一个 worker 启动定时任务（2026-12-05）
# ═══════════════════════════════════════════════════════════════════════════
# WHY：Dash 改为 uvicorn 多 worker 后，每个 worker 都会执行 lifespan →
#      都会 scheduler.start() 并加载同一批 sys_job，等于同一条 cron 被跑 N 遍：
#        · 「运营数据汇总重算」每 30 秒 × N 份并发全量重算 → 脏标记表锁竞争
#        · 「定时任务日志清理」重复 DELETE（幂等但浪费）
# APScheduler 的 max_instances 只在**单进程内**生效，跨进程无效。
#
# 方案：flock 排他锁。抢到锁的进程启动调度器并一直持有 fd；
#      抢不到的直接跳过（日志说明原因）。持锁进程崩溃时内核自动释放锁，
#      uvicorn master 会重启该 worker，它重新走 lifespan → 重新抢锁，可自愈。
_SCHEDULER_LOCK_PATH = '/tmp/dash_scheduler_owner.lock'
_scheduler_lock_fd = None


def _read_lock_owner() -> str:
    """读取当前锁文件中的持有者 pid（仅用于日志）。"""
    try:
        with open(_SCHEDULER_LOCK_PATH, 'r', encoding='utf-8') as fh:
            return fh.read().strip() or 'unknown'
    except Exception:  # noqa: BLE001
        return 'unknown'


def _try_acquire_scheduler_lock() -> bool:
    """尝试获取进程级排他锁；成功返回 True 并保持 fd 打开。"""
    global _scheduler_lock_fd
    if _scheduler_lock_fd is not None:
        return True
    try:
        import fcntl

        fd = os.open(_SCHEDULER_LOCK_PATH, os.O_CREAT | os.O_RDWR, 0o644)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(fd)
            return False
        # 写入持锁 pid，便于排查「定时任务到底跑在哪个进程」
        os.ftruncate(fd, 0)
        os.write(fd, str(os.getpid()).encode())
        _scheduler_lock_fd = fd
        return True
    except Exception as exc:  # noqa: BLE001 - 拿不到锁时宁可不起调度器
        logger.error('获取定时任务锁失败，本进程不启动调度器: {}', exc)
        return False


class SchedulerUtil:
    """
    定时任务相关方法
    """

    @classmethod
    async def init_system_scheduler(cls):
        """
        应用启动时初始化定时任务

        :return:
        """
        if not _try_acquire_scheduler_lock():
            logger.info(
                '定时任务锁已被其他 worker 持有（pid={}），本进程跳过调度器启动',
                _read_lock_owner(),
            )
            return
        logger.info('开始启动定时任务（本进程持有调度器锁 pid={}）...', os.getpid())
        scheduler.start()
        async with AsyncSessionLocal() as session:
            job_list = await JobDao.get_job_list_for_scheduler(session)
            for item in job_list:
                cls.remove_scheduler_job(job_id=str(item.job_id))
                cls.add_scheduler_job(item)
        scheduler.add_listener(cls.scheduler_event_listener, EVENT_ALL)
        logger.info('系统初始定时任务加载成功')

    @classmethod
    async def close_system_scheduler(cls):
        """
        应用关闭时关闭定时任务

        :return:
        """
        if _scheduler_lock_fd is None:
            # 本进程从未启动调度器，无需关闭
            return
        scheduler.shutdown()
        logger.info('关闭定时任务成功')

    @classmethod
    def get_scheduler_job(cls, job_id: Union[str, int]):
        """
        根据任务id获取任务对象

        :param job_id: 任务id
        :return: 任务对象
        """
        query_job = scheduler.get_job(job_id=str(job_id))

        return query_job

    @classmethod
    def add_scheduler_job(cls, job_info: JobModel):
        """
        根据输入的任务对象信息添加任务

        :param job_info: 任务对象信息
        :return:
        """
        job_func = _safe_import_function(job_info.invoke_target)
        job_executor = job_info.job_executor
        if iscoroutinefunction(job_func):
            job_executor = 'default'
        scheduler.add_job(
            func=job_func,
            trigger=MyCronTrigger.from_crontab(job_info.cron_expression),
            args=job_info.job_args.split(',') if job_info.job_args else None,
            kwargs=json.loads(job_info.job_kwargs) if job_info.job_kwargs else None,
            id=str(job_info.job_id),
            name=job_info.job_name,
            misfire_grace_time=1000000000000 if job_info.misfire_policy == '3' else None,
            coalesce=True if job_info.misfire_policy == '2' else False,
            max_instances=3 if job_info.concurrent == '0' else 1,
            jobstore=job_info.job_group,
            executor=job_executor,
        )

    @classmethod
    def execute_scheduler_job_once(cls, job_info: JobModel):
        """
        根据输入的任务对象执行一次任务

        :param job_info: 任务对象信息
        :return:
        """
        job_func = _safe_import_function(job_info.invoke_target)
        job_executor = job_info.job_executor
        if iscoroutinefunction(job_func):
            job_executor = 'default'
        scheduler.add_job(
            func=job_func,
            trigger='date',
            run_date=datetime.now() + timedelta(seconds=1),
            args=job_info.job_args.split(',') if job_info.job_args else None,
            kwargs=json.loads(job_info.job_kwargs) if job_info.job_kwargs else None,
            id=str(job_info.job_id),
            name=job_info.job_name,
            misfire_grace_time=1000000000000 if job_info.misfire_policy == '3' else None,
            coalesce=True if job_info.misfire_policy == '2' else False,
            max_instances=3 if job_info.concurrent == '0' else 1,
            jobstore=job_info.job_group,
            executor=job_executor,
        )

    @classmethod
    def remove_scheduler_job(cls, job_id: Union[str, int]):
        """
        根据任务id移除任务

        :param job_id: 任务id
        :return:
        """
        query_job = cls.get_scheduler_job(job_id=job_id)
        if query_job:
            scheduler.remove_job(job_id=str(job_id))

    @classmethod
    def scheduler_event_listener(cls, event):
        # 获取事件类型和任务ID
        event_type = event.__class__.__name__
        # 获取任务执行异常信息
        status = '0'
        exception_info = ''
        if event_type == 'JobExecutionEvent' and event.exception:
            exception_info = str(event.exception)
            status = '1'
        if hasattr(event, 'job_id'):
            job_id = event.job_id
            query_job = cls.get_scheduler_job(job_id=job_id)
            if query_job:
                query_job_info = query_job.__getstate__()
                # 获取任务名称
                job_name = query_job_info.get('name')
                # 获取任务组名
                job_group = query_job._jobstore_alias
                # 获取任务执行器
                job_executor = query_job_info.get('executor')
                # 获取调用目标字符串
                invoke_target = query_job_info.get('func')
                # 获取调用函数位置参数
                job_args = ','.join(query_job_info.get('args'))
                # 获取调用函数关键字参数
                job_kwargs = json.dumps(query_job_info.get('kwargs'))
                # 获取任务触发器
                job_trigger = str(query_job_info.get('trigger'))
                # 构造日志消息
                job_message = f'事件类型: {event_type}, 任务ID: {job_id}, 任务名称: {job_name}, 执行于{datetime.now().strftime("%Y-%m-%d %H:%M:%S")}'
                job_log = JobLogModel(
                    job_name=job_name,
                    job_group=job_group,
                    job_executor=job_executor,
                    invoke_target=invoke_target,
                    job_args=job_args,
                    job_kwargs=job_kwargs,
                    job_trigger=job_trigger,
                    job_message=job_message,
                    status=status,
                    exception_info=exception_info,
                    create_time=datetime.now(),
                )
                session = SessionLocal()
                JobLogService.add_job_log_services(session, job_log)
                session.close()
