from urllib.parse import quote_plus

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncAttrs
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.orm import DeclarativeBase

from config.db_schema import BUSINESS_DB_SCHEMA, SHARED_DB_SCHEMA
from config.env import DataBaseConfig


def _build_async_database_url(database_name: str):
    if DataBaseConfig.db_type == 'postgresql':
        return (
            f'postgresql+asyncpg://{DataBaseConfig.db_username}:{quote_plus(DataBaseConfig.db_password)}@'
            f'{DataBaseConfig.db_host}:{DataBaseConfig.db_port}/{database_name}'
        )
    if DataBaseConfig.db_type == 'sqlite':
        return f'sqlite+aiosqlite:///{DataBaseConfig.db_file_path}'
    return (
        f'mysql+asyncmy://{DataBaseConfig.db_username}:{quote_plus(DataBaseConfig.db_password)}@'
        f'{DataBaseConfig.db_host}:{DataBaseConfig.db_port}/{database_name}'
    )


SHARED_DATABASE_NAME = DataBaseConfig.shared_db_database or SHARED_DB_SCHEMA
BUSINESS_DATABASE_NAME = DataBaseConfig.business_db_database or BUSINESS_DB_SCHEMA
WORKFLOW_DATABASE_NAME = DataBaseConfig.workflow_db_database or 'workflow_db'
ASYNC_SQLALCHEMY_DATABASE_URL = _build_async_database_url(SHARED_DATABASE_NAME)

if DataBaseConfig.db_type == 'sqlite':
    async_engine = create_async_engine(
        ASYNC_SQLALCHEMY_DATABASE_URL,
        echo=DataBaseConfig.db_echo,
    )
else:
    async_engine = create_async_engine(
        ASYNC_SQLALCHEMY_DATABASE_URL,
        echo=DataBaseConfig.db_echo,
        max_overflow=DataBaseConfig.db_max_overflow,
        pool_size=DataBaseConfig.db_pool_size,
        pool_recycle=DataBaseConfig.db_pool_recycle,
        pool_timeout=DataBaseConfig.db_pool_timeout,
        pool_pre_ping=True,
        connect_args={'charset': 'utf8mb4'},
    )

AsyncSessionLocal = async_sessionmaker(autocommit=False, autoflush=False, bind=async_engine, expire_on_commit=False)

ASYNC_WORKFLOW_SQLALCHEMY_DATABASE_URL = _build_async_database_url(WORKFLOW_DATABASE_NAME)
if DataBaseConfig.db_type == 'sqlite':
    workflow_async_engine = create_async_engine(
        ASYNC_WORKFLOW_SQLALCHEMY_DATABASE_URL,
        echo=DataBaseConfig.db_echo,
    )
else:
    workflow_async_engine = create_async_engine(
        ASYNC_WORKFLOW_SQLALCHEMY_DATABASE_URL,
        echo=DataBaseConfig.db_echo,
        max_overflow=DataBaseConfig.db_max_overflow,
        pool_size=DataBaseConfig.db_pool_size,
        pool_recycle=DataBaseConfig.db_pool_recycle,
        pool_timeout=DataBaseConfig.db_pool_timeout,
        pool_pre_ping=True,
        connect_args={'charset': 'utf8mb4'},
    )

WorkflowAsyncSessionLocal = async_sessionmaker(autocommit=False, autoflush=False, bind=workflow_async_engine, expire_on_commit=False)

from sqlalchemy.orm import DeclarativeBase

class WorkflowBase(AsyncAttrs, DeclarativeBase):
    pass


class Base(AsyncAttrs, DeclarativeBase):
    pass


async def ensure_split_databases():
    if DataBaseConfig.db_type != 'mysql':
        return
    async with async_engine.begin() as conn:
        await conn.execute(text(f'CREATE DATABASE IF NOT EXISTS `{SHARED_DATABASE_NAME}` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci'))
        await conn.execute(text(f'CREATE DATABASE IF NOT EXISTS `{BUSINESS_DATABASE_NAME}` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci'))
        await conn.execute(text(f'CREATE DATABASE IF NOT EXISTS `{WORKFLOW_DATABASE_NAME}` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci'))
