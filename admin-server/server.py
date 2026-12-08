from contextlib import asynccontextmanager
from fastapi import FastAPI
from config.env import AppConfig
from config.get_db import init_create_table
from config.get_redis import RedisUtil
from config.get_scheduler import SchedulerUtil
from exceptions.handle import handle_exception
from middlewares.handle import handle_middleware
from module_admin.controller.sys_controller.cache_controller import cacheController
from module_admin.controller.sys_controller.captcha_controller import captchaController
from module_admin.controller.common_controller.common_controller import commonController, publicController
from module_admin.controller.sys_controller.config_controller import configController
from module_admin.controller.sys_controller.dept_controller import deptController
from module_admin.controller.sys_controller.dict_controller import dictController
from module_admin.controller.sys_controller.log_controller import logController
from module_admin.controller.sys_controller.login_controller import loginController
from module_admin.controller.sys_controller.job_controller import jobController
from module_admin.controller.sys_controller.menu_controller import menuController
from module_admin.controller.sys_controller.notice_controller import noticeController
from module_admin.controller.sys_controller.online_controller import onlineController
from module_admin.controller.sys_controller.post_controler import postController
from module_admin.controller.sys_controller.role_controller import roleController
from module_admin.controller.sys_controller.server_controller import serverController
from module_admin.controller.jk_controller.jk_sjxs_controller import jkSjxsController
from module_admin.controller.jk_controller.jk_jkyw_controller import jkJkywController
from module_admin.controller.jk_controller.jk_zxng_controller import jkZxngController
from module_admin.controller.jk_controller.jk_workflow_controller import jkWorkflowController
from module_admin.controller.sc_controller.sc_ckxs_controller import scCkxsController
from module_admin.controller.sc_controller.sc_datasummary_yw_controller import scDatasummaryYwController
from module_admin.controller.sc_controller.sc_service_village_datasummary_yw_controller import scServiceVillageDatasummaryYwController
from module_admin.controller.sc_controller.sc_service_datasummary_yw_controller import scServiceDatasummaryYwController
from module_admin.controller.sc_controller.sc_operation_stats_controller import scOperationStatsController
from module_admin.controller.sc_controller.sc_qjgl_controller import scQjglController
from module_admin.controller.sc_controller.sc_wifi_tasklist_controller import scWifiTasklistController
from module_admin.controller.sc_controller.sc_wifi_data_controller import scWifiDataController
from module_admin.controller.sc_controller.sc_xcbj_controller import scXcbjController
from module_admin.controller.sc_controller.sc_ljsj_controller import scLjsjController
from module_admin.controller.sc_controller.sc_qzsj_controller import scQzsjController
from module_admin.controller.sc_controller.sc_collection_controller import scCollectionController
from module_admin.controller.yw_controller.yw_yhzz_controller import ywYhzzController
from module_admin.controller.sc_controller.admin_user_sc_controller import adminUserScController
from module_admin.controller.sc_controller.dept_user_controller import deptUserController
from module_admin.controller.sys_controller.user_controller import userController
from module_admin.controller.sys_controller.app_permission_controller import appPermissionController, miniAppController
from module_admin.controller.sys_controller.sys_auth_controller import sysAuthController
from module_admin.controller.sys_controller.workflow_controller import workflowController
from module_admin.controller.sys_controller.mfa_controller import mfaController
from sub_applications.handle import handle_sub_applications
from utils.common_util import worship
from utils.log_util import logger


# 生命周期事件
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info(f'{AppConfig.app_name}开始启动')
    worship()
    await init_create_table()
    app.state.redis = await RedisUtil.create_redis_pool()
    await RedisUtil.init_sys_dict(app.state.redis)
    await RedisUtil.init_sys_config(app.state.redis)
    await SchedulerUtil.init_system_scheduler()
    logger.info(f'{AppConfig.app_name}启动成功')
    yield
    await RedisUtil.close_redis_pool(app)
    await SchedulerUtil.close_system_scheduler()


# 初始化FastAPI对象（生产环境关闭 Swagger/OpenAPI 文档，避免接口结构暴露）
_app_is_dev = AppConfig.app_env == 'dev'
app = FastAPI(
    title=AppConfig.app_name,
    description=f'{AppConfig.app_name}接口文档',
    version=AppConfig.app_version,
    lifespan=lifespan,
    docs_url='/docs' if _app_is_dev else None,
    redoc_url='/redoc' if _app_is_dev else None,
    openapi_url='/openapi.json' if _app_is_dev else None,
)

# 挂载子应用
handle_sub_applications(app)
# 加载中间件处理方法
handle_middleware(app)
# 加载全局异常处理方法
handle_exception(app)


# 加载路由列表
controller_list = [
    {'router': loginController, 'tags': ['登录模块'], 'prefix': '/api/sys'},
    {'router': captchaController, 'tags': ['验证码模块'], 'prefix': '/api/sys'},
    {'router': publicController, 'tags': ['公共模块'], 'prefix': '/api/sys'},
    {'router': userController, 'tags': ['系统管理-用户管理'], 'prefix': '/api/sys'},
    {'router': roleController, 'tags': ['系统管理-角色管理'], 'prefix': '/api/sys'},
    {'router': menuController, 'tags': ['系统管理-菜单管理'], 'prefix': '/api/sys'},
    {'router': deptController, 'tags': ['系统管理-部门管理'], 'prefix': '/api/sys'},
    {'router': postController, 'tags': ['系统管理-岗位管理'], 'prefix': '/api/sys'},
    {'router': dictController, 'tags': ['系统管理-字典管理'], 'prefix': '/api/sys'},
    {'router': jkSjxsController, 'tags': ['功能管理-商机管理'], 'prefix': '/api/jk'},
    {'router': jkJkywController, 'tags': ['功能管理-集团业务'], 'prefix': '/api/jk'},
    {'router': jkZxngController, 'tags': ['功能管理-专线纳管'], 'prefix': '/api/jk'},
    {'router': jkWorkflowController, 'tags': ['功能管理-工单流程管理'], 'prefix': '/api/jk'},
    {'router': scCkxsController, 'tags': ['功能管理-触客蓄水管理'], 'prefix': '/api/sc'},
    {'router': scQjglController, 'tags': ['功能管理-弃降管理'], 'prefix': '/api/sc'},
    {'router': scWifiTasklistController, 'tags': ['功能管理-WiFi任务列表管理'], 'prefix': '/api/sc'},
    {'router': scWifiDataController, 'tags': ['功能管理-WiFi数据管理'], 'prefix': '/api/sc'},
    {'router': scXcbjController, 'tags': ['功能管理-客户信息管理'], 'prefix': '/api/sc'},
    {'router': scLjsjController, 'tags': ['功能管理-蓝军收集管理'], 'prefix': '/api/sc'},
    {'router': scQzsjController, 'tags': ['功能管理-取证收集管理'], 'prefix': '/api/sc'},
    {'router': scCollectionController, 'tags': ['功能管理-收集附件'], 'prefix': '/api/sc'},
    {'router': scDatasummaryYwController, 'tags': ['功能管理-运营数据汇总'], 'prefix': '/api/sc'},
    {'router': scServiceVillageDatasummaryYwController, 'tags': ['功能管理-运营数据汇总(自然村)'], 'prefix': '/api/sc'},
    {'router': scServiceDatasummaryYwController, 'tags': ['功能管理-运营数据汇总(服务中心)'], 'prefix': '/api/sc'},
    {'router': scOperationStatsController, 'tags': ['功能管理-运营数据看板'], 'prefix': '/api/sc'},
    {'router': adminUserScController, 'tags': ['功能管理-市场部管理员'], 'prefix': '/api/sc'},
    {'router': ywYhzzController, 'tags': ['功能管理-隐患整治管理'], 'prefix': '/api/yw'},
    {'router': deptUserController, 'tags': ['部门用户查询'], 'prefix': '/api/sc'},
    {'router': configController, 'tags': ['系统管理-参数管理'], 'prefix': '/api/sys'},
    {'router': noticeController, 'tags': ['系统管理-通知公告管理'], 'prefix': '/api/sys'},
    {'router': logController, 'tags': ['系统管理-日志管理'], 'prefix': '/api/sys'},
    {'router': onlineController, 'tags': ['系统监控-在线用户'], 'prefix': '/api/sys'},
    {'router': jobController, 'tags': ['系统监控-定时任务'], 'prefix': '/api/sys'},
    {'router': serverController, 'tags': ['系统监控-服务监控'], 'prefix': '/api/sys'},
    {'router': cacheController, 'tags': ['系统监控-缓存监控'], 'prefix': '/api/sys'},
    {'router': commonController, 'tags': ['通用模块'], 'prefix': '/api/sys'},
    {'router': appPermissionController, 'tags': ['系统管理-授权管理'], 'prefix': '/api/sys'},
    {'router': sysAuthController, 'tags': ['系统管理-身份权限管理'], 'prefix': '/api/sys'},
    {'router': workflowController, 'tags': ['系统管理-流程管理'], 'prefix': '/api/sys'},
    {'router': miniAppController, 'tags': ['小程序接口'], 'prefix': '/api/sys'},
    {'router': mfaController, 'tags': ['安全认证-MFA'], 'prefix': '/api/sys'},
]

for controller in controller_list:
    app.include_router(
        router=controller.get('router'),
        tags=controller.get('tags'),
        prefix=controller.get('prefix', ''),
    )
