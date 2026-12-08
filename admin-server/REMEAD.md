## dash-fastapi-backend 项目结构说明

本项目是 Dash 管理后台后端，基于 `FastAPI + SQLAlchemy + Redis + APScheduler` 构建。

当前后端与 `Functions_web` 共用数据库体系，其中：

- Dash 后端主要负责管理台接口、权限、字典、监控、集客/市场业务管理
- `Functions_web` 主要负责小程序业务接口
- `module_admin` 已按你当前整理后的方式，拆为 `sys / jk / sc / common` 四类业务目录

## 接口前缀规则

- Dash 后端现在统一按一级业务前缀挂载接口：
- 系统级接口统一挂到 `/api/sys`
- 集客业务接口统一挂到 `/api/jk`
- 市场业务接口统一挂到 `/api/sc`
- 这里的一级前缀只负责按业务域做路由隔离，controller 内部原有子路由保持不变。
- 典型示例：
- 登录：`/api/sys/login`
- 用户管理：`/api/sys/system/user/list`
- 监控任务：`/api/sys/monitor/job/list`
- 商机管理：`/api/jk/system/jk_sjxs/list`
- 触客蓄水：`/api/sc/system/sc_ckxs/list`

## 目录结构

说明：

- 以下目录树基于当前磁盘真实结构整理
- 以“四级目录/文件”为主进行展示
- `__pycache__`、日志明细、缓存目录等运行时噪声文件不展开

```text
dash-fastapi-backend/                              # 管理后台后端项目根目录
├── app.py                                         # 启动入口，使用 uvicorn 运行 server.app
├── server.py                                      # 应用装配入口：生命周期、路由注册、中间件、异常、子应用
├── create_admin.py                                # 初始化管理员账户脚本
├── index.html                                     # 静态页面入口文件
├── .env.dev                                       # 开发环境变量配置
├── .env.prod                                      # 生产环境变量配置
├── ruff.toml                                      # Ruff 代码检查配置
├── REMEAD.md                                      # 当前项目结构说明文档
├── assets/                                        # 静态资源目录
│   └── font/                                      # 字体资源目录
│       └── Arial.ttf                              # Arial 字体文件
├── config/                                        # 基础配置与初始化模块
│   ├── constant.py                                # 系统常量定义
│   ├── database.py                                # 数据库连接、Base、会话配置
│   ├── db_schema.py                               # 数据库 schema 常量与绑定工具
│   ├── env.py                                     # 环境变量与应用配置加载
│   ├── enums.py                                   # 枚举定义
│   ├── get_db.py                                  # 数据库会话获取与建表初始化
│   ├── get_redis.py                               # Redis 客户端初始化
│   ├── get_scheduler.py                           # APScheduler 初始化（flock 保证多 worker 下仅一个进程启动调度器）
│   ├── menu_registry.py                           # 菜单注册配置
│   └── db_bootstrap/                              # 初始化种子数据脚本
│       ├── depts.py                               # 初始化部门数据
│       ├── dicts.py                               # 初始化字典数据
│       ├── menus.py                               # 初始化菜单与权限（含 perms 拆分一次性迁移）
│       ├── reports.py                             # 报表表索引初始化（启动阶段 DDL）
│       └── users.py                               # 初始化用户数据
├── exceptions/                                    # 异常定义与全局异常处理
│   ├── exception.py                               # 自定义异常类
│   └── handle.py                                  # 全局异常处理入口
├── middlewares/                                   # 中间件模块
│   ├── cors_middleware.py                         # 跨域中间件
│   ├── gzip_middleware.py                         # Gzip 压缩中间件
│   └── handle.py                                  # 中间件统一挂载入口
├── sub_applications/                              # 子应用挂载模块
│   ├── handle.py                                  # 子应用挂载总入口
	│   └── staticfiles.py                             # 静态资源挂载（profile上传、xcx_data共享目录、SPA前端）
├── module_admin/                                  # 管理后台核心业务模块
│   ├── annotation/                                # 注解能力
│   │   ├── log_annotation.py                      # 操作日志注解
│   │   └── pydantic_annotation.py                 # Pydantic 校验辅助注解
│   ├── aspect/                                    # 切面能力
│   │   ├── business_scope.py                      # 业务数据范围控制切面
│   │   ├── data_scope.py                          # 通用数据权限切面
│   │   ├── interface_auth.py                      # 接口鉴权切面
│   │   └── scope_perm_auth.py                     # 三级选项卡细粒度校验（场景化/非场景化、三类取证）
│   ├── controller/                                # 路由控制层
│   │   ├── common_controller/                     # 公共接口目录
│   │   │   └── common_controller.py               # 通用上传下载、公共接口
│   │   ├── jk_controller/                         # 集客/即可业务接口目录
│   │   │   ├── jk_cjgl_controller.py              # 抽奖管理接口
│   │   │   ├── jk_cjgl_data_controller.py         # 抽奖参与记录接口
│   │   │   ├── jk_jkyw_controller.py              # 集团业务接口
│   │   │   ├── jk_jtldtz_controller.py            # 集团雷达台账接口
│   │   │   ├── jk_sjxs_controller.py              # 商机管理接口
│   │   │   ├── jk_workflow_controller.py          # 集客工单流程接口
│   │   │   └── jk_zxng_controller.py              # 专线纳管接口
	│   │   ├── sc_controller/                         # 市场业务接口目录
	│   │   │   ├── dept_user_controller.py            # 部门用户查询接口
	│   │   │   ├── sc_ckxs_controller.py               # 触客蓄水管理接口（含场景化/非场景化鉴权）
	│   │   │   ├── sc_collection_controller.py         # 收集附件读取代理
	│   │   │   ├── sc_ljsj_controller.py               # 蓝军收集接口
	│   │   │   ├── sc_qjgl_controller.py               # 弃降管理接口（含场景化/非场景化鉴权）
	│   │   │   ├── sc_qzsj_controller.py               # 取证收集接口（按 type 分三类鉴权）
	│   │   │   ├── sc_wifi_data_controller.py         # WiFi数据管理接口
	│   │   │   ├── sc_wifi_tasklist_controller.py     # WiFi任务列表管理接口
	│   │   │   └── sc_xcbj_controller.py              # 客户信息管理接口
│   │   └── sys_controller/                        # 系统管理与监控接口目录
│   │       ├── app_permission_controller.py       # 小程序应用授权接口
│   │       ├── cache_controller.py                # 缓存监控接口
│   │       ├── captcha_controller.py              # 验证码接口
│   │       ├── config_controller.py               # 参数配置接口
│   │       ├── dept_controller.py                 # 部门管理接口
│   │       ├── dict_controller.py                 # 字典管理接口
│   │       ├── job_controller.py                  # 定时任务接口
│   │       ├── log_controller.py                  # 日志管理接口
│   │       ├── login_controller.py                # 登录认证接口
│   │       ├── menu_controller.py                 # 菜单管理接口
│   │       ├── notice_controller.py               # 通知公告接口
│   │       ├── online_controller.py               # 在线用户接口
│   │       ├── post_controler.py                  # 岗位管理接口
│   │       ├── role_controller.py                 # 角色管理接口
│   │       ├── server_controller.py               # 服务监控接口
│   │       ├── sys_auth_controller.py             # 身份权限接口
│   │       ├── sys_dict_controller.py             # 支撑字典接口
│   │       ├── user_controller.py                 # 用户管理接口
│   │       └── workflow_controller.py             # 流程定义与设计接口
│   ├── dao/                                       # 数据访问层
│   │   ├── common_dao/                            # 公共 DAO 目录（当前预留）
│   │   ├── jk_dao/                                # 集客/即可业务 DAO 目录
│   │   │   ├── jk_cjgl_dao.py                     # 抽奖管理数据访问
│   │   │   ├── jk_cjgl_data_dao.py                # 抽奖记录数据访问
│   │   │   ├── jk_jkyw_dao.py                     # 集团业务数据访问
│   │   │   ├── jk_jtldtz_dao.py                   # 集团雷达台账数据访问
│   │   │   ├── jk_sjxs_dao.py                     # 商机管理数据访问
│   │   │   ├── jk_workflow_dao.py                 # 集客工单流程数据访问
│   │   │   └── jk_zxng_dao.py                     # 专线纳管数据访问
	│   │   ├── sc_dao/                                # 市场业务 DAO 目录
	│   │   │   ├── sc_ckxs_dao.py                     # 触客蓄水数据访问
	│   │   │   ├── sc_qjgl_dao.py                     # 弃降管理数据访问
	│   │   │   ├── sc_wifi_data_dao.py                # WiFi数据访问
	│   │   │   ├── sc_wifi_tasklist_dao.py            # WiFi任务列表数据访问
	│   │   │   └── sc_xcbj_dao.py                     # 客户信息数据访问
│   │   └── sys_dao/                               # 系统类 DAO 目录
│   │       ├── app_permission_dao.py              # 小程序应用授权数据访问
│   │       ├── config_dao.py                      # 参数配置数据访问
│   │       ├── dept_dao.py                        # 部门数据访问
│   │       ├── dict_dao.py                        # 字典数据访问
│   │       ├── job_dao.py                         # 定时任务数据访问
│   │       ├── job_log_dao.py                     # 任务日志数据访问
│   │       ├── log_dao.py                         # 日志数据访问
│   │       ├── login_dao.py                       # 登录认证数据访问
│   │       ├── menu_dao.py                        # 菜单数据访问
│   │       ├── notice_dao.py                      # 通知公告数据访问
│   │       ├── post_dao.py                        # 岗位数据访问
│   │       ├── role_dao.py                        # 角色数据访问
│   │       ├── sys_auth_dao.py                    # 身份权限数据访问
│   │       ├── sys_dict_dao.py                    # 支撑字典数据访问
│   │       └── user_dao.py                        # 用户数据访问
│   ├── entity/                                    # 领域模型层
│   │   ├── do/                                    # ORM 数据对象目录
│   │   │   ├── common_do/                         # 公共 DO 目录（当前预留）
│   │   │   ├── jk_do/                             # 集客/即可业务 DO
	│   │   │   ├── sc_do/                             # 市场业务 DO
	│   │   │   │   ├── sc_ckxs_do.py                  # 触客蓄水数据对象
	│   │   │   │   ├── sc_qjgl_do.py                  # 弃降管理数据对象
	│   │   │   │   ├── sc_wifi_data_do.py             # WiFi数据对象
	│   │   │   │   ├── sc_wifi_tasklist_do.py         # WiFi任务列表对象
	│   │   │   │   └── sc_xcbj_do.py                  # 客户信息数据对象
│   │   │   └── sys_do/                            # 系统类 DO
│   │   └── vo/                                    # 视图对象目录
│   │       ├── common_vo/                         # 公共 VO 目录
│   │       ├── jk_vo/                             # 集客/即可业务 VO
	│   │       ├── sc_vo/                             # 市场业务 VO
	│   │       │   ├── sc_ckxs_vo.py                  # 触客蓄水视图对象
	│   │       │   ├── sc_qjgl_vo.py                  # 弃降管理视图对象
	│   │       │   ├── sc_wifi_data_vo.py             # WiFi数据视图对象
	│   │       │   ├── sc_wifi_tasklist_vo.py         # WiFi任务列表视图对象
	│   │       │   └── sc_xcbj_vo.py                  # 客户信息视图对象
│   │       └── sys_vo/                            # 系统类 VO
│   └── service/                                   # 业务服务层
│       ├── common_service/                        # 公共服务目录
│       │   └── common_service.py                  # 通用上传下载等公共服务
│       ├── jk_service/                            # 集客/即可业务服务目录
│       │   ├── jk_cjgl_data_service.py            # 抽奖记录服务
│       │   ├── jk_cjgl_service.py                 # 抽奖管理服务
│       │   ├── jk_jkyw_service.py                 # 集团业务服务
│       │   ├── jk_jtldtz_service.py               # 集团雷达台账服务
│       │   ├── jk_sjxs_service.py                 # 商机管理服务
│       │   ├── jk_workflow_service.py             # 集客工单流程服务
│       │   └── jk_zxng_service.py                 # 专线纳管服务
	│       ├── sc_service/                            # 市场业务服务目录
	│       │   ├── sc_ckxs_service.py                 # 触客蓄水管理服务
	│       │   ├── sc_qjgl_service.py                 # 弃降管理服务
	│       │   ├── sc_wifi_data_service.py            # WiFi数据管理服务
	│       │   ├── sc_wifi_tasklist_service.py        # WiFi任务列表服务
	│       │   └── sc_xcbj_service.py                 # 客户信息管理服务
│       └── sys_service/                           # 系统服务目录
│           ├── app_permission_service.py          # 小程序应用授权服务
│           ├── cache_service.py                   # 缓存监控服务
│           ├── captcha_service.py                 # 验证码服务
│           ├── config_service.py                  # 参数配置服务
│           ├── dept_service.py                    # 部门服务
│           ├── dict_service.py                    # 字典服务
│           ├── job_log_service.py                 # 任务日志服务
│           ├── job_service.py                     # 定时任务服务
│           ├── login_service.py                   # 登录认证服务
│           ├── log_service.py                     # 日志服务
│           ├── menu_service.py                    # 菜单服务
│           ├── notice_service.py                  # 通知公告服务
│           ├── online_service.py                  # 在线用户服务
│           ├── post_service.py                    # 岗位服务
│           ├── role_service.py                    # 角色服务
│           ├── server_service.py                  # 服务监控服务
│           ├── sys_auth_service.py                # 身份权限服务
│           ├── sys_dict_service.py                # 支撑字典服务
│           └── user_service.py                    # 用户管理服务
├── module_task/                                   # 任务调度相关模块
│   ├── __init__.py                                # 模块初始化文件
│   └── scheduler_test.py                          # 调度任务测试脚本
├── sql/                                           # SQL 脚本与示例数据库
│   ├── dash-fastapi-pg.sql                        # PostgreSQL 初始化脚本
│   ├── dash-fastapi.sql                           # MySQL 初始化脚本
│   ├── jk_sjxs_dept_split.sql                     # 商机部门拆分脚本
│   ├── jk_sjxs_group_name.sql                     # 商机分组名称脚本
│   ├── jk_workflow.sql                            # 集客工单流程脚本
│   ├── migration_add_bbox_index_sc_wifi_data.sql  # WiFi数据 bbox 索引迁移
│   ├── migration_add_report_indexes.sql           # 报表表索引迁移（2026-08-05）
│   ├── migration_add_site_address_sc_xcbj.sql     # 客户信息 site_address 列迁移
│   ├── optimize_sc_xcbj_list.sql                  # 客户信息列表查询优化
│   ├── ry_sqlite.db                               # SQLite 示例数据库
│   └── wf_biz_binding.sql                         # 流程业务绑定脚本
├── utils/                                         # 通用工具模块
│   ├── common_util.py                             # 通用辅助函数
│   ├── cron_util.py                               # Cron 表达式工具
│   ├── data_scope_util.py                         # 数据权限辅助工具
│   ├── log_util.py                                # 日志工具
│   ├── page_util.py                               # 分页工具
│   ├── pwd_util.py                                # 密码处理工具
│   ├── response_util.py                           # 统一响应工具
│   ├── security_util.py                           # 安全工具
│   ├── string_util.py                             # 字符串工具
│   ├── time_format_util.py                        # 时间格式化工具
│   ├── upload_util.py                             # 上传文件工具
│   └── user_events.py                             # 用户事件处理工具
├── logs/                                          # 运行日志目录
├── df_admin/                                      # 管理端文件存储目录
│   ├── download_path/                             # 导出/下载文件目录
│   ├── upload_path/                               # 上传文件目录
│   └── db.sqlite3                                 # SQLite 数据文件
└── dfy_admin/                                     # 兼容目录
    └── upload_path/                               # 上传文件目录
```

## 分层说明

### 1. 启动与装配层

- `app.py`：只负责启动服务。
- `server.py`：是真正的应用装配中心，负责生命周期、Redis 初始化、调度器初始化、中间件、异常处理和路由注册。

### 2. 配置与基础设施层

- `config/`：承载环境变量、数据库、Redis、调度器、schema、初始化种子数据等底层能力。
- `exceptions/` 与 `middlewares/`：提供统一的异常处理和请求处理链。
- `sub_applications/`：负责静态资源或其他子应用的挂载。

### 3. 业务层

- `module_admin/`：后台核心业务模块。
- 当前已按业务域拆分为：
  - `sys_*`：登录、鉴权、用户、角色、菜单、监控、流程等系统级能力
  - `jk_*`：集客/即可业务能力
  - `sc_*`：市场业务能力
  - `common_*`：公共共用能力

### 4. 工具与脚本层

- `utils/`：提供响应、日志、安全、分页、上传、字符串、时间等公共工具。
- `sql/`：存放初始化脚本、专项业务 SQL 和示例库。
- `module_task/`：任务调度相关脚本和测试模块。

## 维护建议

- 新增后台接口时，优先沿用 `controller -> service -> dao -> entity` 分层，不要在 controller 直接写 SQL。
- 新增系统能力放入 `sys_*`；集客业务放入 `jk_*`；市场业务放入 `sc_*`；公共复用能力放入 `common_*`。
- 更新目录结构后，记得同步检查 `server.py` 中的路由注册引用，避免因路径变更导致启动失败。
- **小程序应用权限 DAO 层约定**：`app_permission_dao.py` 中所有按 `phonenumber` 查询 `SysUser` 的方法必须同步过滤 `status='0' AND del_flag='0'`，防止已删除/已禁用用户的权限数据污染活跃用户的权限判断。涉及方法：`get_user_permissions_row_by_phone`、`get_users_permissions_rows_by_phones`、`batch_upsert_permissions`。
- **启动阶段 DDL 约定**：所有 DDL（建表、ALTER TABLE、索引创建、`information_schema` 检查）只能在 `init_create_table()` 启动阶段通过 `config/db_bootstrap/` 模块执行。接口路径中的 session（`get_db()` 注入）禁止执行任何 DDL。
- **数据范围豁免名单**：`utils/data_scope_util.py` 的 `_BYPASS_ROLES` 决定哪些身份不受「二级归属分公司」收敛：
  - `admin` / `system_admin` / `inverted_triangle_admin`
  - 新增「需要看全市数据」的身份时，必须同时加进 `_BYPASS_ROLES` 与前端
    `DataReports/index.tsx` 的 `CAN_VIEW_CITYWIDE_IDENTITIES`，否则后端按区县过滤、前端导出退化为当前页。
  - 踩坑：用户挂在「市场部」这类非区县部门时，`get_district_dept_id` 会解析成「市公司」，
    按 `branch_name='市公司'` 过滤结果是 **0 条**，表现为「什么数据都看不到」。
- **细粒度权限约定**：`config/menu_registry.py` 是 tab/form 权限的唯一注册点。
  - `SYSTEM_FORM_TAB_MAP`：form_key → tab_key；`SYSTEM_FORM_MENU_PERMS`：form_key → 该表单自己的 perms。
  - 数据报表 / 收集管理一个 tab 下挂多个三级选项卡，如果只靠 tab 级 perms，所有选项卡会落到同一个权限上，必须为每个表单显式登记 perms。
  - 需要独立权限但没有对应用户可见菜单的选项卡，用隐藏菜单（`visible=1`）承载 perms，且 `identity_grants` 留空，避免每次启动把管理员取消的勾选授回去。
  - 接口层按记录归属校验时，用 `module_admin/aspect/scope_perm_auth.py`，不要直接在 controller 里拼 perms 字符串。
  - 一次性数据迁移（如权限拆分补授）写在 `config/db_bootstrap/menus.py`，用 `sys_config` 标记保证只执行一次。
  - **Tab 容器权限必须独立**：一个 Tab 下挂多个三级选项卡时，Tab 自身要用独立 perms（如 `system:sc_collection_menu:list`），不能与任何表单共用。共用会导致「共享 perms 保护」拒绝禁用，或按 `menu_id` 删除时连带关闭其它 Tab。
  - 容器菜单显式写 `form_key: None` 和 `button_defs: []`，否则会从 perms 派生出多余表单键与无用按钮；`path` 必须等于 `tab_key`，否则会被动态扫描成重复的空 Tab。

## 性能优化记录（2026-08-05）

### 变更概要

| 优先级 | 改动 | 文件 |
|--------|------|------|
| P0 | 用户列表 N+1 角色查询 → 批量查询 | `dao/sys_dao/user_dao.py`, `service/sys_service/user_service.py` |
| P0 | `sys_user` 复合索引 | `config/db_bootstrap/users.py` |
| P1 | 报表表索引（sc_qjgl / sc_ckxs / sc_wifi_tasklist 共 8 个）| `config/db_bootstrap/reports.py`（新建）、`config/get_db.py` |
| P2 | 授权切换返回 `{phonenumber, app_id, status}` | `service/.../app_permission_service.py`, `controller/.../app_permission_controller.py` |
| P2 | 修复 sc_ckxs DAO 重复 WHERE 拼接 | `dao/sc_dao/sc_ckxs_dao.py` |
| P3 | `init_default_apps()` 标注已废弃 | `service/.../app_permission_service.py` |

### 新增数据库索引

| 表 | 索引名 | 列 | 用途 |
|---|--------|-----|------|
| `sys_user` | `idx_sys_user_dept_work_status` | `(dept_id, work_type, status, user_id)` | 用户列表按部门/用工类型/状态过滤 |
| `sc_qjgl` | `idx_qjgl_status_id` | `(work_order_status, id)` | 弃降管理按工单状态过滤+排序 |
| `sc_qjgl` | `idx_qjgl_phone_id` | `(submitter_phone, id)` | 弃降管理按提交人过滤+排序 |
| `sc_qjgl` | `idx_qjgl_wifi_data_id` | `(wifi_data_id)` | WiFi 关联加速 |
| `sc_ckxs` | `idx_ckxs_status_id` | `(work_order_status, id)` | 触客蓄水按工单状态过滤+排序 |
| `sc_ckxs` | `idx_ckxs_phone_id` | `(submitter_phone, id)` | 触客蓄水按提交人过滤+排序 |
| `sc_ckxs` | `idx_ckxs_wifi_data_id` | `(wifi_data_id)` | WiFi 关联加速 |
| `sc_wifi_tasklist` | `idx_tasklist_status_id` | `(status, id)` | 任务列表按状态过滤+排序 |
| `sc_wifi_tasklist` | `idx_tasklist_phone_id` | `(assigned_user_phone, id)` | 任务列表按指派人过滤+排序 |

索引在服务启动时通过 `ensure_report_indexes()` 自动检查并创建（`IF NOT EXISTS` 语义），无需人工执行 SQL。

### 关键行为变更

1. **用户列表**：`get_user_list_services()` 和 `get_users_by_dept_path_services()` 不再逐用户查询角色，改为先收集本页 `user_id` → 调用 `UserDao.get_roles_by_user_ids()` 一次性批量获取（同时覆盖管理用户和普通用户），按 `user_id` 回填。SQL 数量从 `1 + N` 降为固定 4~5 次。

2. **授权切换**：`PUT /api/sys/system/auth-manage/toggle` 成功响应新增 `data: {phonenumber, app_id, status}`，前端不再需要额外验证请求。

3. **应用初始化**：`AppPermissionService.init_default_apps()` 已废弃，所有 DDL 统一在 `init_create_table()` 启动阶段执行。

## WiFi数据管理接口文档

### 接口列表

| 方法 | 路径 | 说明 | 权限 |
|------|------|------|------|
| GET | `/api/sc/system/sc_wifi_data/list` | 分页查询WiFi数据（支持地图视野范围 bbox） | `system:sc_wifi_data:list` |
| GET | `/api/sc/system/sc_wifi_data/sync-meta` | 获取数据同步摘要 | `system:sc_wifi_data:list` |
| GET | `/api/sc/system/sc_wifi_data/{row_id}` | 获取单条记录详情 | `system:sc_wifi_data:query` |
| POST | `/api/sc/system/sc_wifi_data` | 新增单条记录 | `system:sc_wifi_data:add` |
| POST | `/api/sc/system/sc_wifi_data/bulk` | **批量导入记录** | `system:sc_wifi_data:add` |
| PUT | `/api/sc/system/sc_wifi_data/{row_id}` | 更新记录 | `system:sc_wifi_data:edit` |
| DELETE | `/api/sc/system/sc_wifi_data/{ids}` | 删除记录 | `system:sc_wifi_data:remove` |
| POST | `/api/sc/system/sc_wifi_data/cache/clear` | 清理Redis缓存 | `system:sc_wifi_data:edit` |

### 地图视野范围查询（bbox）

列表接口 `GET /api/sc/system/sc_wifi_data/list` 新增四个可选查询参数，用于地图场景按视野范围过滤点位：

| 参数 | 类型 | 说明 |
|------|------|------|
| `min_lng` | float | 视野西侧经度 |
| `min_lat` | float | 视野南侧纬度 |
| `max_lng` | float | 视野东侧经度 |
| `max_lat` | float | 视野北侧纬度 |

**约束**：
- 四个参数必须**同时传递**。缺少任意一个返回 400 错误。
- 不传 bbox 时保留原列表接口行为，不影响其他管理页面。
- 过滤逻辑：`WHERE longitude BETWEEN min_lng AND max_lng AND latitude BETWEEN min_lat AND max_lat`，叠加现有 `city`、`district` 等条件。
- 排序：`ORDER BY id ASC`（稳定排序，避免翻页时重复或漏点）。

**响应**：bbox 查询时额外返回 `query_bbox` 字段：

```json
{
  "code": 200,
  "rows": [],
  "total": 3568,
  "page_num": 1,
  "page_size": 1000,
  "has_next": true,
  "query_bbox": {
    "min_lng": 105.50,
    "min_lat": 30.48,
    "max_lng": 105.68,
    "max_lat": 30.61
  }
}
```

**Redis 缓存**：bbox 查询使用独立缓存键（坐标保留 5 位小数进入 key），TTL 60 秒。非 bbox 查询保持 TTL 300 秒。

**数据库索引**：
```sql
CREATE INDEX idx_sc_wifi_data_lng_lat_id
    ON sc_wifi_data (longitude, latitude, id);
```

### 批量导入接口详情

**接口路径**: `POST /api/sc/system/sc_wifi_data/bulk`

**权限标识**: `system:sc_wifi_data:add`（沿用单条新增权限）

**Content-Type**: `application/json`

#### 请求参数

```json
{
  "rows": [
    {
      "date": "2026-06-01",
      "city": "遂宁市",
      "district": "船山区",
      "service_center": "XX服务中心",
      "wifi_mac": "AA:BB:CC:DD:EE:FF",
      "wifi_operator": "中国联通",
      "longitude": 105.123456,
      "latitude": 30.123456
    }
  ]
}
```

**字段说明**:

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| rows | array | 是 | 待导入数据列表，1~10000行 |
| rows[].date | string | 是 | 日期（YYYY-MM-DD） |
| rows[].city | string | 是 | 地市 |
| rows[].district | string | 是 | 区县 |
| rows[].service_center | string | 否 | 服务中心 |
| rows[].wifi_mac | string | 是 | WiFi Mac地址 |
| rows[].wifi_operator | string | 否 | WiFi运营商 |
| rows[].longitude | float | 否 | 经度 |
| rows[].latitude | float | 否 | 纬度 |
| rows[].task_status | string | 否 | 任务状态，默认"待处理" |

#### 响应参数

```json
{
  "code": 200,
  "success": true,
  "msg": "操作成功",
  "data": {
    "total": 2000,
    "success": 1998,
    "failed": 2,
    "errors": [
      {
        "row_index": 18,
        "message": "WiFi Mac不能为空"
      }
    ]
  }
}
```

**响应字段说明**:

| 字段 | 类型 | 说明 |
|------|------|------|
| data.total | int | 请求总行数 |
| data.success | int | 成功插入行数 |
| data.failed | int | 失败行数 |
| data.errors | array | 错误详情列表 |
| data.errors[].row_index | int | 行号（从0开始，对应请求中数组下标） |
| data.errors[].message | string | 错误信息 |

#### 实现特性

1. **按 wifi_mac 匹配 upsert**：库中已存在该 MAC → 更新除经纬度外的字段；不存在 → 全量新增（见下方「upsert 语义」）
2. **批量执行**：新增行批量 INSERT（每 1000 行一批），更新行按主键批量 UPDATE，整个请求只提交一次事务，失败时回滚整个批次
3. **单次缓存清理**: 成功后只清理一次Redis缓存（`sc_wifi:list:v1:*`）
4. **字段校验**: 保持与单条新增接口一致的校验规则
5. **默认值**: 新增行的 `task_status` 默认设为"待处理"

#### 前端调用示例

```typescript
// API定义
export async function bulkImportWifiData(rows: WifiDataRow[]) {
  return request({
    method: 'POST',
    url: '/api/sc/system/sc_wifi_data/bulk',
    json: { rows }
  });
}

// 调用示例
const result = await bulkImportWifiData(excelRows);
console.log(`成功: ${result.data.success}, 失败: ${result.data.failed}`);
if (result.data.errors.length > 0) {
  result.data.errors.forEach(err => {
	    console.log(`第 ${err.row_index + 1} 行: ${err.message}`);
	  });
	}
```

### 批量导入 upsert 语义（2026-09-08 新增）

批量导入接口由无条件全量新增改为按 `wifi_mac` 匹配的 upsert：

- **匹配键**：`wifi_mac`。库中已存在该 MAC 的行 → 更新；不存在 → 全量新增（含经纬度）。
- **更新时保留（不覆盖）的字段**：
  - `longitude` / `latitude`：地图点位坐标，上传不更新经纬度，点位不漂移；
  - `task_status` / `finished_at`：触客业务进度，导入模板无这两列，覆盖会把已蓄水/已完结的点位重置为待处理；
  - `wifi_mac`：匹配键本身。
- **更新时覆盖的字段**：Excel 行中其余所有字段（日期、地市、区县、服务中心、运营商、采样指标等）；Excel 空单元格对应字段更新为 NULL。
- **文件内重复 MAC**：同一文件内重复出现的 MAC 以最后一条为准，只落库一次。
- **保持不变的语义**：逐行必填校验、专业管理员归属校验、整批单事务（任一数据库错误整批回滚并逐行报错）、成功后单次清理 Redis 缓存。
- **查询实现**：按 MAC 批量反查已存在记录 id（IN 子句每 500 个一批）；更新使用 ORM 按主键批量 UPDATE（`synchronize_session=False`），不触发 `task_status` 的 ORM 联动事件（更新本就保留任务状态）。

### WiFi task_status → task_progress_detail 自动联动

当 `sc_wifi_data.task_status` 变为 **`已蓄水`** 或 **`已完结`** 时，`ScWifiData` 模型上的 ORM `before_update` 事件会自动在 `sc_wifi_tasklist.task_progress_detail` 中追加一条 `"第N次": "<状态>"` 记录。

**实现位置**：`module_admin/entity/do/sc_do/sc_wifi_data_do.py`

**触发方式**（已全部改为 ORM 更新以确保事件触发）：
- CKXS 工单状态同步：`sc_ckxs_service.py::_sync_wifi_task_status()` → load → assign → flush
- 管理后台编辑：`sc_wifi_data_dao.py::edit_sc_wifi_data()` → load → setattr → flush

**联动链路**：
```
小程序 sc_ckxs → work_order_status = '已蓄水'
  → Functions_web ORM → sc_wifi_data.task_status = '已蓄水'
    → Dash ORM before_update → task_progress_detail += "第N次": "已蓄水"

小程序 sc_xcbj → 带 wifi_data_id
  → Functions_web 事务内 → sc_wifi_data.task_status = '已完结'
    → Dash ORM before_update → task_progress_detail += "第N次": "已完结"
```

## WiFi任务列表点位管理接口文档（2026-09-07 新增）

针对 `sc_wifi_tasklist.point_coords`（点位坐标 JSON 数组）新增点位粒度的增删接口。此前点位只能通过新增/编辑任务接口整体替换 `point_coords` 整串 JSON，现在可以直接追加/移除单个点位，后端同步维护 `point_count` 与触客进度。

### 点位数据结构

`point_coords` 存储 JSON 数组，每个元素为一个点位对象：

```json
[{"id": 1212, "lat": 30.56227064, "lng": 105.60841267}]
```

| 字段 | 类型 | 说明 |
|------|------|------|
| id | int | 点位ID（对应 `sc_wifi_data.id`），任务内唯一 |
| lat | float | 纬度（可选） |
| lng | float | 经度（可选） |

### 接口列表

| 方法 | 路径 | 说明 | 权限 |
|------|------|------|------|
| POST | `/api/sc/system/sc_wifi_tasklist/{task_id}/points` | 向任务追加点位（支持批量，按点位ID去重） | `system:sc_wifi_tasklist:edit`（表单权限 `map_management/map_form:edit`） |
| DELETE | `/api/sc/system/sc_wifi_tasklist/{task_id}/points/{point_ids}` | 从任务删除点位（多个ID逗号分隔） | `system:sc_wifi_tasklist:edit`（表单权限 `map_management/map_form:edit`） |

### 新增点位接口详情

**接口路径**: `POST /api/sc/system/sc_wifi_tasklist/{task_id}/points`

**Content-Type**: `application/json`

#### 请求参数

```json
{
  "points": [
    {"id": 1212, "lat": 30.56, "lng": 105.60},
    {"id": 1313}
  ]
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| points | array | 是 | 待追加点位列表，至少 1 个 |
| points[].id | int | 是 | 点位ID（对应 `sc_wifi_data.id`） |
| points[].lat | float | 否 | 纬度 |
| points[].lng | float | 否 | 经度 |

#### 响应参数

```json
{
  "code": 200,
  "success": true,
  "msg": "新增成功，追加 1 个点位",
  "data": {
    "added": 1,
    "point_count": 3,
    "point_coords": [{"id": 1}, {"id": 1212, "lat": 30.56, "lng": 105.60}, {"id": 1313}]
  }
}
```

#### 实现特性

1. **按点位ID去重**：已存在于任务 `point_coords` 中的点位自动跳过（历史数据中字符串形式的ID同样按数值去重），不会重复追加。
2. **point_count 同步**：追加成功后 `point_count` 自动更新为最新点位数量，无需前端再调编辑接口。
3. **数据范围守卫**：专业管理员（specialty）与任务编辑接口同口径守卫（任务归属本服务中心，回退场景仅本人任务），其余身份行为不变。
4. **失败场景**：任务不存在 / `point_coords` 格式异常 / 全部点位均已存在时返回失败信息，不落库。

### 删除点位接口详情

**接口路径**: `DELETE /api/sc/system/sc_wifi_tasklist/{task_id}/points/{point_ids}`

`point_ids` 为需要删除的点位ID，多个以逗号分隔，例如 `/api/sc/system/sc_wifi_tasklist/136/points/3313,6500`。

#### 响应参数

```json
{
  "code": 200,
  "success": true,
  "msg": "删除成功，移除 1 个点位",
  "data": {
    "removed": 1,
    "point_count": 2,
    "point_coords": [{"id": 3313}, {"id": 9399}]
  }
}
```

#### 实现特性

1. **point_count 同步**：删除成功后 `point_count` 自动更新为剩余点位数量。
2. **触客进度联动清理**：被删点位在 `task_progress_detail` 中的触客进度一并删除，避免进度视图残留已不存在的点位；`sc_task_progress_visit` 触客时间明细保留（历史可追溯）。
3. **数据范围守卫**：与新增点位接口同口径（任务归属守卫）。
4. **失败场景**：任务不存在 / `point_coords` 格式异常 / 任务中无匹配点位时返回失败信息，不落库。

### 前端调用示例

```typescript
// 追加点位
export async function addTaskPoints(taskId: number, points: TaskPoint[]) {
  return request({
    method: 'POST',
    url: `/api/sc/system/sc_wifi_tasklist/${taskId}/points`,
    json: { points }
  });
}

// 删除点位
export async function deleteTaskPoints(taskId: number, pointIds: number[]) {
  return request({
    method: 'DELETE',
    url: `/api/sc/system/sc_wifi_tasklist/${taskId}/points/${pointIds.join(',')}`
  });
}
```
