from sqlalchemy import text
from config.database import async_engine, AsyncSessionLocal, Base, ensure_split_databases, WorkflowAsyncSessionLocal, workflow_async_engine
from config.env import DataBaseConfig
from config.db_bootstrap.depts import seed_default_depts
from config.db_bootstrap.dicts import (
    ensure_jk_sjxs_multi_operator_fields,
    ensure_notice_dict_data,
)
from config.db_bootstrap.menus import (
    ensure_auth_manage_menu,
    ensure_feature_manage_with_dict_support_menu,
    ensure_standard_button_menus,
    ensure_collection_perm_split_once,
    ensure_inverted_triangle_identity_once,
    ensure_sync_role_menu_grants,
    ensure_split_scope_permissions_once,
    ensure_waf_tool_menu,
    remove_normal_user_menu,
    seed_default_menus_if_empty,
)
from config.db_bootstrap.reports import ensure_report_indexes
from config.db_bootstrap.sc_datasummary import (
    ensure_datasummary_recalc_job,
    ensure_sc_datasummary_dirty_seed,
)
from config.db_bootstrap.sc_tables import (
    ensure_sc_qjgl_return_reason_history,
    ensure_sc_reviewer_name_columns,
    ensure_sc_village_id_columns,
    ensure_sc_wifi_tasklist_creator_columns,
)
from config.db_bootstrap.users import (
    ensure_remove_admin_type_columns,
    ensure_admin_user,
    ensure_identity_nickname_map_config,
    ensure_post_codes,
    ensure_sys_admin_user_jk_table_renamed,
    ensure_sys_admin_user_sc_table_schema,
    ensure_sys_user_identity_integrity,
    ensure_sys_user_lock_date_column,
    ensure_sys_user_work_order_no_column,
    ensure_user_cleanup_job,
    sync_external_users,
    sync_user_role_from_admin_user_type,
)
from utils.log_util import logger


async def get_db():
    """
    每一个请求处理完毕后会关闭当前连接，不同的请求使用不同的连接

    :return:
    """
    async with AsyncSessionLocal() as current_db:
        yield current_db


async def get_workflow_db():
    """
    获取工作流数据库会话

    :return:
    """
    async with WorkflowAsyncSessionLocal() as current_db:
        yield current_db


async def init_create_table():
    """
    应用启动时初始化数据库连接

    :return:
    """
    logger.info('初始化数据库连接...')
    await ensure_split_databases()
    async with async_engine.begin() as conn:
        await ensure_sys_admin_user_jk_table_renamed(conn)
        await conn.run_sync(Base.metadata.create_all)
    async with AsyncSessionLocal() as session:
        await ensure_sys_user_lock_date_column(session)
        await ensure_sys_user_work_order_no_column(session)
        await ensure_user_cleanup_job(session)
        await ensure_remove_admin_type_columns(session)
        await ensure_sys_admin_user_sc_table_schema(session)
        await sync_external_users(session)
        await sync_user_role_from_admin_user_type(session)
        await ensure_sys_user_identity_integrity(session)
        await seed_default_menus_if_empty(session)
        await remove_normal_user_menu(session)
        await ensure_auth_manage_menu(session)
        await ensure_standard_button_menus(session)
        await ensure_feature_manage_with_dict_support_menu(session)
        await ensure_waf_tool_menu(session)
        await ensure_post_codes(session)
        await seed_default_depts(session)
        await ensure_admin_user(session)
        await ensure_identity_nickname_map_config(session)
        await ensure_notice_dict_data(session)
        await ensure_jk_sjxs_multi_operator_fields(session)
        await ensure_report_indexes(session)
        await ensure_sc_wifi_tasklist_creator_columns(session)
        await ensure_sc_village_id_columns(session)
        await ensure_sc_reviewer_name_columns(session)
        await ensure_sc_qjgl_return_reason_history(session)
        await ensure_sc_datasummary_dirty_seed(session)
        await ensure_datasummary_recalc_job(session)
        patched_count = await ensure_sync_role_menu_grants(session)
        if patched_count > 0:
            logger.info(f'sys_role_menu授权已按身份授权管理同步，本次更新{patched_count}个角色')
        await ensure_split_scope_permissions_once(session)
        await ensure_collection_perm_split_once(session)
        await ensure_inverted_triangle_identity_once(session)
        await session.commit()

    from module_admin.entity.do.sys_do.workflow_do import WfFlowDefinition, WfFlowNode, WfFlowNodeApprover, WfFlowTransition, WfInstance, WfInstanceNode, WfInstanceLog, WfTodo
    from config.database import WorkflowBase, WorkflowAsyncSessionLocal
    async with workflow_async_engine.begin() as conn:
        await conn.run_sync(WorkflowBase.metadata.create_all)

    if DataBaseConfig.db_type == 'mysql':
        workflow_schema = DataBaseConfig.workflow_db_database or 'workflow_db'
        async with WorkflowAsyncSessionLocal() as wf_session:
            workflow_migrations = [
                ('wf_flow_node', 'pos_x', "ADD COLUMN pos_x INT DEFAULT 0 COMMENT '画布X坐标'"),
                ('wf_flow_node', 'pos_y', "ADD COLUMN pos_y INT DEFAULT 0 COMMENT '画布Y坐标'"),
                ('wf_flow_transition', 'sort_order', "ADD COLUMN sort_order INT DEFAULT 0 COMMENT '排序'"),
            ]
            for table_name, col_name, col_def in workflow_migrations:
                try:
                    check = await wf_session.execute(
                        text(
                            "SELECT 1 FROM information_schema.COLUMNS "
                            "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :tbl "
                            "AND COLUMN_NAME = :col LIMIT 1"
                        ),
                        {'schema': workflow_schema, 'tbl': table_name, 'col': col_name},
                    )
                    if check.first() is None:
                        await wf_session.execute(text(f"ALTER TABLE {table_name} {col_def}"))
                except Exception:
                    pass
            await wf_session.commit()

    logger.info('数据库连接成功')
