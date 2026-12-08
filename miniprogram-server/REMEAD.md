# WXApp Backend - 核心功能函数后端 (Functions Service)

本项目是一个基于 FastAPI 构建的高性能后端服务，在本项目体系中承担 **【核心业务功能 (Core Business Functions)】** 的角色。

## 核心定位
*   **后端能力调用**：集成并调用各种后端业务逻辑（如酬金发展、宽带发展统计等）。
*   **高并发处理**：专为移动端（微信小程序）或大屏展示提供高性能的数据查询与计算服务。
*   **AI 逻辑集成**：作为 AI 模块的承载端，处理复杂的算法逻辑与数据交互。
*   **数据共享中心**：与 `Dash-FastAPI-Admin` 共享底层数据库，通过管理系统配置好的用户信息进行业务鉴权。
*   **分工意义** ：它是系统的“发动机”，负责执行最核心、最繁重的业务计算任务。

## 🚀 核心技术栈

- **框架**: FastAPI (Python 3.11+)
- **服务器**: Gunicorn + Uvicorn (多进程异步架构)
- **数据库**: SQLAlchemy (支持 MySQL / SQLite 兼容加载)
- **缓存**: Redis (集成 `fastapi-cache2`)
- **反向代理**: Nginx
- **环境管理**: Conda (`ossenv` 环境)

## 🗄️ 数据库说明

本项目与 `Dash-FastAPI-Admin` 共享数据库，生产环境统一使用 **MySQL**（库名：`dfy_wxapp`）。

### 切换到 MySQL
1. 修改本项目 `.env` 的数据库连接信息，指向 `dfy_wxapp`。
2. 修改 `Dash-FastAPI-Admin` 后端的 `.env.dev/.env.prod` 数据库连接信息，指向同一个 `dfy_wxapp`。
3. 使用 `/root/diaofuyuan/backend/manage_services.sh restart` 重启全套服务，确保 MySQL/Redis/Nginx 配置与进程全部一致。

> 说明：
> - `app.db` 仅作为历史遗留文件保留，当前生产不再依赖 SQLite 数据源。
> - 小程序端与管理后台共享用户与权限表，主要使用 `sys_user`、`sys_app`、`sys_appermission`。
> - 管理后台新增“身份授权管理”后，后台身份授权主要由 `sys_auth` 控制；本服务仍以小程序应用授权表 `sys_appermission` 为准。
> - 抽奖业务与管理后台共享 `jk_cjgl`、`jk_cjgl_data`，其中 `jk_cjgl.lottery_url` 用于保存已生成的抽奖落地链接。

## 🧩 DICT 接单记录模块 (yw_dict)

本服务提供业务记录（DICT 接单需求）接口，数据来源于 `yw_dict` 表，常用字段包括 `order_time`（接单时间）、`support_time`（解决时间）、`is_timeout`（是否超时）。

## 🧩 集客商机模块 (jk_sjxs)

本服务提供集客商机数据的增删改查接口，数据来源于 `jk_sjxs` 表（业务库 `biz_CoreData`）。每条记录与提交人 `user_id` 绑定，用户只能读取或修改自己提交的商机。

## 🧩 办公终端维护模块 (yw_bgwh)

本服务提供办公终端故障维护记录的增删改查接口，数据来源于 `yw_bgwh` 表（业务库 `biz_CoreData`）。支持故障图片（`/data/bgwh/imgs/`）与视频（`/data/bgwh/video/`）的上传与访问，媒体文件落地至 Nginx 静态目录，无需登录即可通过 URL 直接访问。

## 🧩 工作流模块 (workflow)

本服务提供工作流定义、节点、审批人、流转条件的增删改查接口，数据来源于 `workflow_db` 数据库。支持在管理后台配置审核流程，然后通过 `wf_biz_binding` 将流程绑定到具体业务类型。

### 核心表结构
| 表名 | 说明 |
|------|------|
| `wf_flow_definition` | 流程定义表（流程名称、业务类型、版本、状态） |
| `wf_flow_node` | 流程节点表（开始/审批/抄送/条件/结束节点） |
| `wf_flow_node_approver` | 节点审批人配置表 |
| `wf_flow_transition` | 流程流转条件表（连线） |
| `wf_biz_binding` | 业务流程绑定表（绑定业务类型与流程定义） |
| `wf_instance` | 流程实例表（记录每条业务的审核状态） |
| `wf_instance_record` | 流程实例记录表（记录每步审核操作） |

## 🧩 工作流审核实例模块 (workflow_instance)

本服务提供工作流审核实例的管理接口，用于实现业务工单的审核流转功能。通过 `wf_biz_binding` 表将审核流程绑定到具体业务类型，然后在业务提交时创建审核实例。

### 核心功能
- **发起审核**：根据业务类型查找绑定的流程定义，创建审核实例
- **执行审批**：审批人对当前节点执行通过/驳回操作
- **查询待办**：获取当前用户需要审批的流程实例列表
- **流程状态**：查询流程实例详情和审核记录

### 审核状态说明
| 状态 | 说明 |
|------|------|
| `pending` | 进行中 |
| `approved` | 已通过 |
| `rejected` | 已拒绝 |
| `cancelled` | 已取消 |

## 📂 项目结构

```text
backend/                                  # 项目根目录
├── app/                                  # FastAPI 应用代码（路由、模型、配置、中间件等）
│   ├── core/                             # 核心能力：环境、数据库、安全、加密
│   │   ├── crypto.py                     # AES-128-CBC 加解密封装（payload 加密/解密）
│   │   ├── database.py                   # SQLAlchemy engine/session/Base 与 get_db()
│   │   ├── env.py                        # 读取 backend/.env 并注入环境变量
│   │   └── security.py                   # JWT 创建/校验、refresh token、Redis 限流
│   ├── models/                           # ORM 模型（数据库表映射）
│   │   ├── __init__.py                   # 模型包初始化
│   │   ├── chat_conversation.py          # 单聊会话对（双人对话）模型
│   │   ├── chat_message.py               # 单聊消息模型
│   │   ├── chat_operation_log.py         # 消息操作日志模型（撤回/删除）
│   │   ├── chat_session.py               # 用户会话列表模型（每人一份）
│   │   ├── my_workorder.py               # 我的工单相关表模型
│   │   ├── notice.py                     # 公告/通知相关表模型
│   │   ├── remuneration.py               # 酬金/发展统计相关表模型
│   │   ├── sys_dict.py                   # yw_dict 业务接单表模型
│   │   ├── user.py                       # 用户表模型
│   │   ├── user_session.py               # 会话/refresh token 存储模型
│   │   ├── yw_bgwh.py                    # 办公终端维护表模型
│   │   ├── workflow.py                   # 工作流定义/节点/审批人/流转条件模型
│   │   ├── workflow_binding.py           # 工作流绑定/实例/实例记录模型
│   │   ├── jk/                           # 集客部门模型
│   │   │   ├── jk_jkyw.py                # 集客业务表模型
│   │   │   ├── jk_zxng.py                # 专线能管表模型
│   │   │   ├── jk_sjxs.py                # 集客商机表模型
│   │   │   ├── jk_sjxs_operator.py       # 集客商机运营商子表模型
│   │   │   ├── jk_sjxs_business.py       # 集客商机业务子表模型
│   │   │   ├── jk_workflow.py            # 集客工作流表模型
│   │   │   └── jk_lottery.py             # 抽奖配置/抽奖记录共享表模型
│   │   └── sc/                           # 市场部门模型
│   │       ├── sc_ckxs.py                # 宽带信息登记表模型
│   │       └── sc_qjgl.py                # 弃降管理登记表模型
│   ├── routers/                          # API 路由层（FastAPI APIRouter）
│   │   ├── ai.py                         # AI 对话与 SSE 流式输出接口
│   │   ├── apps.py                       # 应用列表与权限控制接口
│   │   ├── auth.py                       # 登录/鉴权/会话/刷新 token 等接口
│   │   ├── chat.py                       # 单聊消息/会话接口
│   │   ├── chat_ws.py                    # 单聊 WebSocket 推送入口
│   │   ├── my_workorder.py               # 我的工单 CRUD 等接口
│   │   ├── notice.py                     # 公告/通知接口
│   │   ├── remuneration.py               # 酬金/统计接口
│   │   ├── sys_dict.py                   # DICT 接单记录模块接口
│   │   ├── config.py                     # 系统配置接口（腾讯地图 Key 等）
│   │   ├── yw_bgwh.py                    # 办公终端维护增删改查及文件上传接口
│   │   ├── workflow.py                   # 工作流流程定义管理接口
│   │   ├── jk/                           # 集客部门路由
│   │   │   ├── jk_jkyw.py                # 集客业务增删改查接口
│   │   │   ├── jk_zxng.py                # 专线能管增删改查接口
│   │   │   ├── jk_sjxs.py                # 集客商机增删改查接口
│   │   │   └── jk_lottery.py             # 抽奖配置/参与/记录接口
│   │   └── sc/                           # 市场部门路由
│   │       ├── sc_ckxs.py                # 宽带信息登记增删改查及文件上传接口
│   │       └── sc_qjgl.py                # 弃降管理增删改查及文件上传接口
│   ├── schemas/                          # Pydantic 模型（请求/响应体校验与序列化）
│   │   ├── auth.py                       # 认证相关请求/响应模型
│   │   ├── chat.py                       # 单聊消息/会话请求与响应模型
│   │   ├── my_workorder.py               # 我的工单相关请求/响应模型
│   │   ├── notice.py                     # 公告/通知相关请求/响应模型
│   │   ├── remuneration.py               # 酬金/统计相关请求/响应模型
│   │   ├── sys_dict.py                   # DICT 接单记录模块请求/响应模型
│   │   ├── ai.py                         # AI 对话请求/响应模型
│   │   ├── apps.py                       # 应用权限请求/响应模型
│   │   ├── yw_bgwh.py                    # 办公终端维护请求/响应模型
│   │   ├── workflow.py                   # 工作流相关请求/响应模型
│   │   ├── jk/                           # 集客部门 Schema
│   │   │   ├── jk_jkyw.py                # 集客业务请求/响应模型
│   │   │   ├── jk_zxng.py                # 专线能管请求/响应模型
│   │   │   └── jk_sjxs.py                # 集客商机请求/响应模型
│   │   └── sc/                           # 市场部门 Schema
│   │       ├── sc_ckxs.py                # 宽带信息登记请求/响应模型
│   │       └── sc_qjgl.py                # 弃降管理请求/响应模型
│   ├── services/                         # 服务层封装（第三方能力/复用逻辑）
│   │   ├── __init__.py                   # 服务包初始化
│   │   ├── auth_service.py               # JWT 鉴权、当前用户获取、在线状态更新
│   │   ├── ai/                           # AI / OCR 能力
│   │   │   ├── ai_service.py             # AI 流式对话调用（OpenAI 兼容接口）
│   │   │   ├── ckxs_ocr_service.py       # 蓄水话费账单 OCR 引擎（PaddleOCR v5，含审核评分）
│   │   │   └── qjgl_ocr_service.py       # 弃降身份证 OCR 引擎
│   │   ├── message_service.py            # 单聊消息业务逻辑（发送/接收/撤回/删除）
│   │   ├── message_retention_service.py  # 单聊消息保留期清理（默认 30 天自动删除）
│   │   ├── session_service.py            # 会话业务逻辑（创建/列表/缓存）
│   │   ├── websocket_service.py          # WebSocket 连接管理与离线队列
│   │   ├── notice_service.py             # 通知公告查询逻辑
│   │   ├── remuneration_service.py       # 酬金/统计查询逻辑
│   │   ├── my_workorder_service.py       # 我的工单增删改查逻辑
│   │   ├── sys_dict_service.py           # DICT 接单记录增删改查逻辑
│   │   ├── yw_bgwh_service.py            # 办公终端维护增删改查及文件存储逻辑
│   │   ├── VerifyCode_service.py         # 阿里云短信验证码发送封装
│   │   ├── jk/                           # 集客部门服务
│   │   │   ├── jk_jkyw/jk_jkyw_service.py    # 集客业务增删改查逻辑
│   │   │   ├── jk_zxng/jk_zxng_service.py    # 专线能管增删改查逻辑
│   │   │   ├── jk_sjxs/jk_sjxs_service.py    # 集客商机增删改查逻辑
│   │   │   └── jk_lottery/jk_lottery_service.py  # 抽奖短码解析、配置查询、参与记录逻辑
│   │   └── sc/                           # 市场部门服务
│   │       ├── sc_ckxs/sc_ckxs_service.py    # 宽带信息登记增删改查、文件存储、**OCR 自动审核**
│   │       ├── sc_ckxs_ocr/sc_ckxs_ocr_service.py  # 话费账单 OCR 结果保存与查重逻辑
│   │       ├── sc_qjgl/sc_qjgl_service.py    # 弃降管理增删改查及文件存储逻辑
│   │       ├── sc_file_cleanup.py        # 附件清理队列与后台补偿循环
│   │       └── sc_shared.py              # SC 共享工具（Dash WiFi 缓存清理等）
│   ├── __init__.py                       # app 包初始化
│   └── main.py                           # 应用入口：路由/中间件、Redis 缓存、静态资源挂载等
├── data/                                 # 静态资源目录（对外挂载到 /data）
│   ├── apk/                              # 安装包目录
│   │   └── yslpOA.apk                    # Android 安装包
│   ├── avator/                           # 头像资源目录
│   │   ├── man.jpeg                      # 默认头像（男）
│   │   └── woman.png                     # 默认头像（女）
│   ├── img/                              # 图片资源目录
│   │   ├── 123.png                       # 图片资源
│   │   ├── ai_assistant.png              # 图片资源
│   │   ├── bg.jpg                        # 图片资源（背景）
│   │   ├── bottom_icon.png               # 图片资源（底部图标）
│   │   ├── logo.png                      # 图片资源（Logo）
│   │   ├── navbar3.svg                   # 图片资源（导航图标）
│   │   └── robot.png                     # 图片资源
│   ├── ios/                              # 预留：iOS 安装包或相关资源目录
│   └── svg/                              # 预留：SVG 图标资源目录
├── df_admin/                             # 管理端文件落地目录（上传/下载中转）
│   ├── download_path/                    # 管理端导出/下载目录
│   └── upload_path/                      # 管理端上传目录
│       └── avatar/                       # 小程序头像上传落地目录
├── logs/                                 # 日志目录
│   └── 2025-12-30_error.log              # 历史错误日志样例
├── scripts/                              # 脚本工具目录
│   └── import_data.py                    # Excel 导入脚本（to_sql 写入表）
├── .env                                  # 运行配置（数据库/OpenAI/Redis/短信等）
├── __init__.py                           # 包初始化文件
├── api.md                                # 接口文档/对接说明
├── app.db                                # SQLite 数据库文件（本地/历史用途）
├── check_config.py                       # 启动前自检（环境变量/数据库/依赖/Redis）
├── README.md                             # 本文档
├── redis_cache.rdb                       # Redis RDB 持久化文件
├── redis_start.sh                        # 启动 Redis（本地回环 + protected-mode）
├── redis_stop.sh                         # 停止 Redis（shutdown 优先，失败则强杀）
├── pyproject.toml                        # Python 项目配置与依赖管理（含 OCR 版本严格锁定）
├── start.sh                              # 启动后端（Gunicorn + UvicornWorker）
└── stop.sh                               # 停止后端（释放 36474 端口占用）
```

## 🚀 快速操作指南

| 任务 | 命令 | 备注 |
| :--- | :--- | :--- |
| **后台启动** | `nohup bash start.sh > output.log 2>&1 &` | 建议方式，关闭终端不影响运行 |
| **停止服务** | `bash stop.sh` | 自动清理相关进程 |
| **查看日志** | `tail -f output.log` | 实时查看后端运行状态和报错 |
| **启动 Redis** | `bash redis_start.sh` | 缓存加速必须先启动 Redis |
| **停止 Redis** | **`bash redis_stop.sh`** | 优雅关闭 Redis |
| **全套重启** | `bash /root/diaofuyuan/backend/manage_services.sh restart` | 推荐：统一处理 Nginx/MySQL/Redis/两套后端 |

## 🛠️ 运行指南

### 1. Redis 缓存与安全管理
在使用后端服务前，建议先启动 Redis 以开启数据缓存功能。为了系统安全，Redis 已进行了加固：

- **本地回环绑定**: Redis 仅监听 `127.0.0.1` 和 `::1`，拒绝一切非本地连接请求。
- **启动 Redis**:
  ```bash
  ./redis_start.sh
  ```
- **代码级保护**: 后端连接 Redis 时会校验 URL，严禁连接非本地 Redis 实例，防止缓存劫持。
- **停止 Redis**:
  ```bash
  ./redis_stop.sh
  ```

### 2. 后端服务与全接口鉴权
后端使用 Gunicorn 管理多进程工作者（Worker），默认监听本地 `127.0.0.1:36474`。

- **全局安全网关 (AuthGuardMiddleware)**:
  - 为了数据安全，系统启用了全局鉴权中间件。
  - 除了 `/auth/` 开头的认证接口和 `/data/` 开头的公开静态资源外，**所有 API 接口均必须登录后访问**。
  - 未携带有效 `Authorization: Bearer <token>` 的请求将直接返回 `401 Not Authenticated`。
- **启动/重启后端**:
  ```bash
  ./start.sh
  ```
  *注：脚本会自动进行环境自检，清理残留进程，并根据配置加载加密中间件。*

## 🧑‍🎨 头像上传与访问

- **上传接口**: `POST /auth/avatar`（`multipart/form-data`，字段名 `file`）
- **存储位置**: `/root/diaofuyuan/backend/Functions_web/backend/df_admin/upload_path/avatar`
- **数据库字段**: `sys_user.avatar` 存储 `"/data/avatar/<filename>"` 形式的访问路径
- **访问方式**: 通过 `GET /data/avatar/<filename>` 直接访问（无需 Token）
- **生产环境访问前缀**: 统一使用 `https://www.example.com/api`，例如 `https://www.example.com/api/data/avatar/<filename>`
- **默认头像**: 未上传头像时返回 `/data/avator/man.jpeg` 或 `/data/avator/woman.png`（生产访问为 `https://www.example.com/api/data/avator/...`）

### 3. Nginx 反向代理与 SSL 配置
项目使用 Nginx 进行反向代理，并已配置全站 HTTPS 加密访问。配置由 `/root/diaofuyuan/backend/manage_services.sh` 统一管理。

- **主访问域名**: `https://www.example.com`
- **配置操作**:
  ```bash
  cd /root/diaofuyuan/backend
  bash manage_services.sh reload_nginx
  ```

## 🌐 域名与 HTTPS 说明

为了确保微信小程序的合规性与安全性，系统已完成 SSL 证书部署：

- **SSL 证书路径**: `/root/diaofuyuan/Nginx/`
- **协议优化**: 启用 TLSv1.2/1.3。SSE 流式接口在小程序端兼容性优先，HTTPS 入口默认使用 HTTP/1.1。
- **云服务器配置**: 必须在华为云安全组中开放 **443 (HTTPS)** 端口，其他业务端口仅本地回环可访问。

### 接口访问地址 (API Endpoints)
系统对外仅提供 **HTTPS (443)** 统一入口；其余端口仅绑定 `127.0.0.1`，不可公网访问。

| 服务类型 | HTTPS 统一访问地址 (生产) | 内部源端口 |
| :--- | :--- | :--- |
| **核心业务 API** | `https://www.example.com/api/` | `127.0.0.1:36474` |
| **管理后台 API** | `https://www.example.com/dash-api/` | `127.0.0.1:9099` |
| **管理系统前端** | `https://www.example.com/dash/` | `127.0.0.1:2296` |

> **提示**：
> 1. **生产环境**：微信小程序上线必须使用 **HTTPS** 地址。
> 2. **安全建议**：生产环境仅保留对外 `443`，其余服务端口只监听本地回环即可。

---

## ✅ 小程序应用权限接口 (与管理后台联动)

微信小程序前端进入首页/功能页时，需要向本服务请求”当前用户可访问的应用列表”，用于控制入口展示与页面跳转逻辑。

- **接口**：`GET /apps/list`
- **鉴权**：可选鉴权（未登录时返回所有应用但 `authorized=false`；已登录时根据权限表判断 `authorized`）
- **缓存控制**：响应头已添加 `Cache-Control: no-cache, no-store, must-revalidate, private`，确保小程序端不会缓存过期权限数据，权限变更实时生效。
- **数据来源**：与 `Dash-FastAPI-Admin` 共用同一套库表：
  - `sys_app`：定义应用清单（分类、图标、跳转动作、排序）
  - `sys_app_permission`：存储用户对应用的启用/禁用状态（`status='0'` 启用，`status='1'` 禁用），以 `user_id` 关联 `sys_user`
- **关键约定**：以 `sys_user.user_id` 作为权限关联主键，管理后台通过手机号定位用户后写入同表
- **职责边界**：
  - 本接口只控制微信小程序首页应用卡片与功能页入口是否可见
  - `Dash-FastAPI-Admin` 后台菜单、路由和按钮权限由 `sys_auth` 与 `/system/authorization/my-access` 控制
  - 因此小程序”可见应用”和后台”可见菜单”是两套并行能力，互不替代
- **稳定性修复 (2026-07)**：
  - 管理后台 `app_permission_dao.py` 中按手机号查询权限的方法已补充 `status='0' AND del_flag='0'` 过滤，防止已删除/已禁用用户的权限数据污染活跃用户的权限判断
  - 本接口响应已添加 `Cache-Control` 头，防止微信小程序缓存过期权限数据

**访问示例**
- 生产（HTTPS 统一入口）：`https://www.example.com/api/apps/list`

**响应示例**
```json
{
  "categories": [
    { "id": "0", "name": "市场", "icon": "..." },
    { "id": "1", "name": "集客", "icon": "..." }
  ],
  "appsByCategory": {
    "0": [
      { "id": "remuneration", "name": "酬金", "icon": "...", "tap": "navigateToRemuneration", "authorized": true },
      { "id": "store", "name": "厅销", "icon": "...", "tap": "handleModuleTap", "authorized": false }
    ],
    "1": [
      { "id": "writing", "name": "AI写作", "icon": "...", "tap": "handleModuleTap", "authorized": true }
    ]
  }
}
```

> 说明：当 `sys_appermission` 中不存在某个应用的记录时，默认 `authorized=false`（即默认禁用）。

## 🔐 与管理后台身份授权的关系

管理后台近期新增了“身份授权管理”模块，用于给不同系统身份分配 Electron 管理台页面权限。本服务与其关系如下：

- **后台身份授权**：
  - 底层表为 `sys_auth`
  - 控制后台左侧菜单、页面路由、表单按钮
  - 当前身份包括 `super_admin`、`system_admin`、`customer_admin`、`cloud_network_admin`、`market_admin`
  - 后台前端通过 `/system/authorization/my-access` 获取最终 `tabs/forms`
- **小程序应用授权**：
  - 底层表为 `sys_app + sys_appermission`
  - 控制小程序首页应用入口是否显示
  - 由本服务通过 `/apps/list` 聚合返回
- **统一说明**：
  - 两端共用用户体系与数据库，但权限模型不同
  - 如果后台已经给某身份开放页面，不代表小程序端应用一定可见；反之亦然
  - 排查权限问题时，需要先区分是后台菜单问题还是小程序入口问题

## 🎰 抽奖模块联动说明

本服务已接入与 `Dash-FastAPI-Admin` 同步的抽奖能力，小程序、H5 二维码页、后台抽奖配置共用同一套数据源。

- **共享表**：
  - `jk_cjgl`：抽奖配置表，保存奖项、概率、驻点单位名称、活动时间、`lottery_no` 与 `lottery_url`
  - `jk_cjgl_data`：抽奖参与记录表，保存姓名、手机号、单位、IP、中奖结果
- **最新约定**：
  - `jk_cjgl` 只保存抽奖配置，不再混存参与者个人信息
  - 抽奖参与记录统一写入 `jk_cjgl_data`
  - 同一个 `lottery_no` 会生成固定不变的短码 `code`，对应的 `lottery_url` 也保持唯一且可复用
- **主业务路径**：
  - `POST /lottery/config`：保存/更新抽奖配置，并同步返回 `lottery_no`、`lottery_url` 与二维码 `data_url`
  - `GET /lottery/config`：按 `code` 或最新配置读取抽奖配置
  - `GET /lottery/link`：由 12 位 `lottery_no` 生成可投放到二维码的短码
  - `POST /lottery/entry`：抽奖开始前写入抽奖参与记录并返回 `record_no`
  - `POST /lottery/result`：按 `record_no` 回写中奖结果
  - `POST /lottery/record`：一次性补写完整抽奖记录
  - `GET /lottery/my-prizes`：按手机号查询本人中奖记录
  - `GET /lottery/winners`：读取公示列表
- **兼容路径**：保留 `/public/lottery/*` 旧地址，便于历史二维码继续访问。
- **鉴权与加密**：
  - `POST /lottery/config`：**强制鉴权**，不强制加密，适合管理配置。
  - 其余接口：跳过 `AuthGuardMiddleware` 与 AES 加密，适合小程序落地页直接调用。
- **短码约定**：
  - `lottery_no` 固定为 12 位编号
  - `GET /lottery/link` 返回的 `code` 可直接用于二维码参数
  - `GET /lottery/config?code=...` 同时支持传短码或直接传 12 位编号
- **同步约定**：
  - 管理后台与小程序端均可通过 `POST /lottery/config` 配置奖项并生成/保存 `lottery_url`
  - 小程序端通过 `/lottery/config` (GET) 拉取配置，优先通过 `/lottery/entry`、`/lottery/result` 两步写入参与与中奖结果
  - 若前端场景无法拆分两步，仍可通过 `/lottery/record` 一次性补写完整抽奖记录
  - 两端读取的是同一套 `jk_cjgl`/`jk_cjgl_data` 数据，因此中奖公示、我的奖品、后台记录保持一致
  - `/lottery/entry` 会结合手机号与 IP 做幂等/防重复校验，避免同一用户重复参与

详细字段与请求示例请参考 [api.md](./api.md#13-抽奖模块-lottery)。

## 🧾 短信验证码登录能力说明

后端内置了针对微信小程序的短信验证码登录能力，基于阿里云短信服务实现。

- **发送验证码接口**: `POST /auth/send-code`
  - 入参为手机号（`SendSmsRequest`），必须已存在于 `sys_user.phonenumber`。
  - 调用阿里云接口发送短信。**优化点**：接口增加了耗时监控日志，并透传阿里云侧的具体错误（如模板变量缺失），方便快速定位延迟或欠费等问题。
  - 将验证码写入数据库 `sys_user.verify_code` 字段，并写入 Redis 键 `wxapp:verify_code:<phone>`，有效期 120 秒。
  - 同一手机号在两分钟内多次点击“获取验证码”时，始终以**最后一次发送的验证码**为准，旧验证码会被自动淘汰。

- **验证码登录接口**: `POST /auth/phone/code-login`
  - 入参为手机号和验证码（`PhoneCodeLoginRequest`）。
  - **一次性消费逻辑**：系统采用 Redis Lua 原子脚本实现验证码的“取出即焚”。
  - 验证码一旦被验证成功（或失败尝试），在缓存中会立即失效，彻底杜绝重放攻击。
  - 只有在“手机号 + 验证码”匹配且在 2 分钟有效期内时才允许登录。
  - 登录成功后，数据库中的验证码也会被同步清空。

## 🆕 新增应用的操作流程 (后端步骤)

如果您需要在微信小程序前端新增一个应用入口，请按照以下后端步骤进行操作：

### 1. 在 `sys_app` 表中注册应用
首先，您需要在数据库的 `sys_app` 表中插入该应用的定义。

**SQL 示例：**
```sql
INSERT INTO sys_app (app_id, app_name, category_id, category_name, icon, tap_action, sort) 
VALUES (
  'new_app_id',      -- 应用唯一 ID (例如: 'finance')
  '财务助手',         -- 前端显示的名称
  '0',               -- 分类 ID (0:市场, 1:集客, 2:云网, 3:网络)
  '市场',             -- 分类名称
  'https://...',     -- 图标 URL (建议使用 SVG)
  'handleModuleTap', -- 前端点击触发的函数名
  5                  -- 在分类内的排序 (数字越小越靠前)
);
```

### 2. (可选) 在 `sys_app_permission` 表中分配权限
默认情况下，新应用对所有用户都是 **”未授权”** 状态。如果您想让特定用户立即看到并使用该应用，需要插入权限记录。

**SQL 示例：**
```sql
INSERT INTO sys_app_permission (user_id, app_id, status) 
VALUES (100, 'new_app_id', '0'); -- status='0' 表示启用，user_id 为 sys_user 中的用户ID
```

### 3. 权限即时生效
`/apps/list` 接口已设置 `Cache-Control: no-cache` 响应头，权限变更后小程序端刷新即可立即生效，无需等待缓存过期。

### 4. 前端调用验证
前端小程序刷新后，调用 `GET /apps/list` 接口，在返回的 `appsByCategory` 对应分类下即可看到新增的应用对象。

---

## 💼 我的工单 (MyWorkOrder)

新模块用于用户在小程序端管理个人工单记录。

- **模型定义**: `app/models/my_workorder.py`
- **接口定义**: `app/routers/my_workorder.py`
- **功能点**:
  - 支持工单的 CRUD（增删改查）操作。
  - **安全性**: 接口强制执行 AES-128-CBC 加密协议传输。
  - **字段**: 用户名 (`user_name`)、手机号 (`user_phone`)、卡片名称 (`card_name`)、工单数量 (`order_count`)。

详细 API 文档请参考 [api.md](./api.md#10-我的工单-myworkorder)。

---

## 🔀 工作流模块 (Workflow)

本服务集成了工作流流程定义管理能力，支持可视化配置审批节点、条件分支、抄送节点等。当前仅提供**流程定义管理**功能，不含流程实例运行时逻辑。

### 核心特性
- **独立数据库**: 工作流模块使用独立数据库 `workflow_db`，与系统管理库 `sys_AppData` 和业务库 `biz_CoreData` 分离
- **灵活的流程定义**: 支持多种节点类型（开始、审批、抄送、结束）
- **多种审批模式**: 支持或签（一人通过即可）、会签（所有人必须通过）、依次审批
- **多种审批人类型**: 支持指定人员、角色、部门主管、提交人上级
- **节点驳回**: 支持配置驳回跳转节点
- **流程设计器**: 可视化画布，拖拽节点、连线，配置审批人

### 节点类型说明

| 节点类型 | 说明 | 特殊属性 |
|---------|------|---------|
| `start` | 开始节点 | 无审批人，仅作为流程入口 |
| `approve` | 审批节点 | 支持配置多个审批人，支持或签/会签/依次审批 |
| `cc` | 抄送节点 | 仅通知，无需审批 |
| `end` | 结束节点 | 无审批人，作为流程终点 |

### 审批人类型说明

| 审批人类型 | 说明 | ref_id |
|-----------|------|--------|
| `fixed_user` | 指定人员 | 用户ID |
| `role` | 角色 | 角色ID |
| `dept_leader` | 部门主管 | 无需填写 |
| `submitter_leader` | 提交人上级 | 无需填写 |

### 审批模式说明

| 审批模式 | 说明 |
|---------|------|
| `OR` | 或签：一人通过即可 |
| `AND` | 会签：所有人必须通过 |
| `SEQUENCE` | 依次审批：按顺序逐个审批 |

### 主要接口

- **流程定义管理**:
  - `POST /workflow/definitions`：创建流程定义
  - `GET /workflow/definitions`：查询流程定义列表
  - `GET /workflow/definitions/{flow_id}`：获取流程定义详情
  - `PUT /workflow/definitions/{flow_id}`：更新流程定义
  - `DELETE /workflow/definitions/{flow_id}`：删除流程定义

详细 API 文档请参考 [api.md](./api.md#14-工作流模块-workflow)。

### 流程设计器前端功能

#### 节点组件
- **审批节点**: 支持配置多个审批人，显示审批模式和审批人列表
- **抄送节点**: 仅通知，无需审批
- **开始节点**: 流程入口，仅有一个
- **结束节点**: 流程终点，所有分支最终连接到此节点

#### 连线功能
- 所有节点支持拖拽连线
- Handle 大小：10px，hover 时变为 12px
- 支持从源节点拖拽到目标节点创建连线

#### 人员选择器
- 支持按姓名/用户名搜索
- 支持按电话号码搜索
- 支持按部门筛选
- 支持按职位类型筛选
- 支持批量选择多人

---

## 🔍 蓄水（sc_ckxs）话费账单 OCR 自动审核

> 审核口径于 **2026-09-23 整体重置**：由「判断是不是话费账单 + 文本评分」改为
> **「图片内容是否与表单填写的关键人信息一致」**（人证一致性校验）。

### 1. 触发机制

| 项 | 值 |
| :--- | :--- |
| 触发方式 | 后台 daemon 线程 `ocr-audit-loop`，由 `app/main.py` 启动 `_start_audit_thread()` |
| 执行间隔 | 环境变量 `SC_CKXS_AUDIT_INTERVAL_SECONDS`，默认 **30 秒** |
| 每轮处理量 | **仅 1 条** |
| 选取条件 | `work_order_status = '待处理'`，`ORDER BY id ASC LIMIT 1` |
| 审核对象 | `app_imgs_path`（现场照片，**图片**；`video_path` 不参与审核） |
| 手动触发 | `POST /sc_ckxs/auto-audit`（参数 `pass_score` 仅供诊断留痕，不作判定依据） |

### 2. 审核规则（评分口径）

核对 `contact_name` / `contact_phone` 是否出现在上传图片中：

| 姓名命中 | 手机号命中 | 审核分 | 工单状态 | 说明 |
| :---: | :---: | ---: | :--- | :--- |
| ✅ | ✅ | **100** | `已蓄水` | 直接通过 |
| ❌ | ✅ | **70** | `已蓄水` | 直接通过（账单页常不显示姓名，属常态） |
| ✅ | ❌ | 0 | `待管理员审批` | 转人工，需核对账单归属 |
| ❌ | ❌ | 0 | `已拒绝` | 回填 `return_reason`，提示重新提交 |
| — | — | 0 | `待管理员审批` | 表单两项均未填写，无从自动核对 |

**额外状态**：`重复拒绝` —— 图片或号码查重命中时直接拒绝，且**不写入** `sc_ckxs_ocrdata` / `sc_ckxs_ocrcheck`。

#### 图片内容查重（OCR 之前执行）

比对**现场照片**与历史记录，命中即判重复。

| 图片字段 | 指纹列 | 是否参与查重 |
| :--- | :--- | :--- |
| `app_imgs_path`（现场照片） | `app_imgs_hash` | ✅ **是** |
| `inquiry_comparison_path`（问查算比单） | `inquiry_comparison_hash` | ❌ 否（列已预留） |

> **为什么排除问查算比单**（2026-09-23 实测 1323 条有图工单）：
> 问查算比单存在大量复用 —— 单个文件被 **13 条**工单共用；**120 条**工单的现场照片
> 与问查算比单是同一个文件。说明它更像共用的表单/模板，纳入查重会造成大量误拦
> （全量跨字段比对将拦 **404 条**；只查现场照片为 **75 条**）。
> 如需启用，把 `inquiry_comparison_path` 加进 `DEDUP_IMAGE_FIELDS` 即可。

**比对原则：同字段之间比对**（现场照片只与现场照片比），避免跨字段误判。

**比对范围（双层，全量）**：

| 层 | 数据源 | 生命周期 |
| :--- | :--- | :--- |
| 活跃层 | `sc_ckxs.app_imgs_hash`（**所有**工单行） | 随工单存在 |
| 持久层 | `sc_ckxs_ocrcheck`（`identifier_type = 3`） | **永久** |

> **为什么必须两层**：活跃层的指纹随工单被删除（用户重新提交会删单）而消失。
> 若只查活跃层，用户删单后重传同一张图即可绕过。持久层保留工单删除后的指纹。

**执行时机与成本**：

| 时机 | 函数 | 成本 |
| :--- | :--- | :--- |
| **提交工单时**（`POST /sc_ckxs/`） | `check_image_dup_before_create()`，重复则返回 **409** | 毫秒级（仅算哈希，**不跑 OCR**） |
| **自动审核时**（第 1 步，OCR 之前） | `check_image_hash_duplicate()`，命中则判重复拒绝并**跳过 OCR** | 毫秒级，省约 13 秒 |

**指纹落库**：仅审核通过时写入持久层（`do_save_ocr_result(image_hashes=[...])`）。

**历史回填**（2026-09-23 已完成）：扫描磁盘为 1324 条工单补齐现场照片指纹，
其中 **32 张重复图、涉及 75 条记录**。回填后查重在实战中拦下 **15 条**重复提交，
回退原因精确指明来源工单，例如：

```
【自动审核】该账单图片已提交过（来源工单：SC_CKXS_2026092216105136，
时间：2026-09-23 12:27），请勿重复提交同一张图片；请上传新的账单截图后重新提交。
```

> 该来源工单的图被 5 个不同的人（张红/韩国语/张伟/李勇等）重复提交，均被拦下。



**来源追溯**：`sc_ckxs_ocrdata.source_work_order_no` 记录产生该指纹/号码的工单号。

原本 `sc_ckxs_ocrdata` 与 `sc_ckxs` **互不引用**（无任何连接键），因此查重只能回答
「这张图提交过吗」，**无法回答「与哪个工单重复」**。加上该列后即可反查：

```sql
-- 由指纹追踪到首次提交的工单
SELECT c.identifier_value AS 指纹, d.source_work_order_no AS 来源工单, d.created_at
FROM sc_ckxs_ocrcheck c
JOIN sc_ckxs_ocrdata d ON d.id = c.ocr_result_id
WHERE c.identifier_type = 3 AND c.identifier_value = '<指纹>';
```

回退原因也会据此指名来源（历史记录无该字段时降级为「历史提交记录，来源工单未记录」）：

> 【自动审核】该账单图片已提交过（首次提交工单：SC_CKXS_2026092209400523，时间：2026-09-23 11:01），请勿重复提交同一张图片；请上传新的账单截图后重新提交。

- 迁移：`migrations/add_source_work_order_no_to_ocrdata.sql`（幂等，含索引）
- **不加外键**：工单会在重新提交时被删除，外键会导致删除失败
- 历史 66 行该列为 NULL（当时未记录，无法回溯）


**为什么需要它**：账单页面对号码打码（`191****6218`），号码查重命中率低；而同一张图会被配上
不同表单反复提交。实测数据（2026-09-23）：

- 1316 条有图记录 → **1273 张唯一图片** → **32 张重复图，涉及 75 条记录**
- 重复记录状态分布：待处理 29 / 已蓄水 22 / 已拒绝 20 / 待管理员审批 4
- 典型样本：`id=1268 罗艳春` 与 `id=1269 罗艳琼` 共用同一张图（**不同的人**）；
  `id=785 陈俊印(13800000000)` 与 `id=787 陈俊印(13800000000)` 共用同一张图（同人不同号）

**`identifier_type` 取值约定**：

| 值 | 含义 |
| :--- | :--- |
| 1 | 手机号 |
| 2 | 宽带账号 |
| 3 | **图片哈希（SHA-256）** |

> 约束 `chk_sc_ckxs_identifier_type` 需允许 1,2,3 —— 见
> `migrations/allow_image_hash_identifier_type.sql`（幂等）。

**`重复拒绝` 可重新提交**（2026-09-23 起）：`resubmit_sc_ckxs` 的状态校验放宽为
`已拒绝 / 已驳回 / 重复拒绝`。若不开放重提，该状态工单会**永久残留**
（实例：`id=985` 自 2026-09-17 卡住）。重提会删除记录，但**图片哈希仍留在
`sc_ckxs_ocrcheck` 中** —— 若用户再次上传同一张图，仍会被拦下。


### 3. 打码降级匹配

账单页面本身对敏感信息打码，无法做全等比对，因此按「可见位必须一致、打码位跳过」匹配。

#### 姓名 `_name_matches(db_name, ocr_text)`

| 库值 | 图中 | 结果 | 依据 |
| :--- | :--- | :---: | :--- |
| `高女士` | `高**` | ✅ | 剥离打码符取可见部分「高」，库值以其开头 |
| `龙远尚` | `龙远尚` | ✅ | 未打码，整体包含 |
| `欧阳娜` | `欧阳**` | ✅ | 复姓自然支持 |
| `高女士` | `郭**` | ❌ | 库值不以「郭」开头 |
| **`陈`** | `陈**` | ✅ | **单字姓名**：须为「该字 + 打码符」 |
| **`陈`** | `陈` | ✅ | 整段文本恰为该字 |
| **`陈`** | `主` / `餐` / `用户` | ❌ | 单字姓名**禁用「包含即命中」**，否则任意文本都会误命中 |

> ⚠️ 库中约有 **116 条单字姓名**（如「陈」「丁」），故单字姓名单独收紧处理。

#### 手机号 `_phone_matches(db_phone, ocr_text, min_visible=6)`

| 库值 | 图中 | 结果 | 依据 |
| :--- | :--- | :---: | :--- |
| `13800000000` | `手机号：135****1042` | ✅ | 前 3 位 + 后 4 位匹配 |
| `13800000000` | `13800000000` | ✅ | 未打码，整体包含 |
| `13800000000` | `8131****5769` | ✅ | 后段等于库值末尾，前段 `131` 与库值开头一致（容忍 OCR 混入前导数字 `8`） |
| `13800000000` | `13800000000` | ❌ | 无打码且不包含完整号码 |
| `13800000000` | `189***9280` | ❌ | 后段 `9280` ≠ 库值末尾 |
| `13800000000` | `129.10` / `0.10` | ❌ | 可见数字不足 `min_visible`，防金额/验证码误命中 |

> 后段必须等于库值末尾（打码显示保留后 4 位）；前段须与库值开头一致。

### 4. 已拒绝/转人工的回退原因

通过时 `return_reason` 置 `None`（清空历史原因）；未通过时由 `_build_return_reason()` 生成，
统一带 `【自动审核】` 前缀，便于与人工退回原因区分：

- **已拒绝**
  `【自动审核】未通过，工单已拒绝：未找到关键人姓名「郭先生」；未找到关键人手机号「198****8929」。（表单填写：姓名 郭先生，手机号 198****8929）请确认上传本人当月话费账单，核对姓名与手机号后重新提交。`
- **待管理员审批（仅姓名命中）**
  `【自动审核】需人工核对：图片中仅匹配到关键人姓名「龙远尚」（识别到 龙远尚），未匹配到手机号 199****5852。请确认账单是否属于本人，或补充含本人号码的账单页。`

### 5. 关键实现文件

| 文件 | 职责 |
| :--- | :--- |
| `app/services/ai/ckxs_ocr_service.py` | OCR 引擎 `PPOCRv5OCR`：`predict_texts`（全部文本）、`filter_bill_rows`（筛账单行）、`evaluate_phone_bill`（评分）、`extract_bill_details`（抽取号码） |
| `app/services/sc/sc_ckxs/sc_ckxs_service.py` | `auto_audit_pending_ckxs`（审核主流程）、`_match_contact_in_items`（一致性校验）、`_name_matches` / `_phone_matches`（打码降级）、`_build_return_reason`（回退原因）、`_mark_audit_failure`（失败登记）、`_start_audit_thread`（线程） |
| `app/services/sc/sc_ckxs_ocr/sc_ckxs_ocr_service.py` | `check_ocr_duplicates`（查重）、`do_save_ocr_result`（保存）、`_ascii_values`（非 ASCII 值过滤） |
| `utils/` → `app/routers/sc/sc_ckxs.py` | 手动触发接口 `POST /sc_ckxs/auto-audit` |

### 6. ⚠️ 实现注意事项（踩坑记录）

1. **必须用 `predict_texts()` 取原始文本**
   `_collect_rows` / `recognize_image` 只保留含账单关键词（话费账单、账单周期、登录号、
   手机号、宽带帐号/账号、智能组网、泛智能终端）的文本行，**姓名会被直接丢弃**。
   审核需核对姓名，故必须先 `predict_texts()` 拿全部文本，再用 `filter_bill_rows()` 筛账单行 ——
   **一次推理两者兼得**，避免重复推理（单次约 10 秒）。

2. **`sc_ckxs_ocrcheck.identifier_value` 是 `ascii_bin` 列**
   建表时为 `CHARACTER SET ascii COLLATE ascii_bin`。传入含中文的值（如标签未剥离的
   `宽带账号025****`）会触发 MySQL **1267**：
   `Illegal mix of collations (ascii_bin,IMPLICIT) and (utf8mb4_0900_ai_ci,COERCIBLE)`。
   所有写库/查库路径必须经 `_ascii_values()` 过滤。**该异常曾导致审核停滞 20 天**（见下条）。

3. **审核队列会被坏记录永久阻塞**
   每轮按 id 升序取第一条且失败时不改状态，则同一条永远被重选、后续记录永远排不到。
   曾因 1267 异常卡住 `id=270` 达 20 天，积压 **975 条**待处理并刷出 **1.4 万条**错误日志。
   现由 `MAX_AUDIT_RETRIES = 3` 兜底：连续失败 3 次转 `待管理员审批` 并写 `return_reason`。

4. **SQL 异常后必须先 `rollback` 再改状态**
   SQL 异常会污染会话，且回滚后 ORM 实例属性已过期，直接读属性会二次抛错。
   须 `db.rollback()` → 重新 `query` 取实例 → 再登记失败。

5. **打码值不可入库**
   含 `*` 的值无查重价值，且非 ASCII 会触发 1267，`_is_usable_number()` 会拦截。

6. **`_extract_value_after_colon` 需处理无冒号写法**
   实拍图中标签与号码间为空格（`宽带账号0825S****`），原实现仅在存在冒号时截取，
   会把中文前缀一起返回。现补充了标签剥离分支。

7. **不支持 HEIC 会导致该类工单永远无法自动审核**（已于 2026-09-23 修复）
   iPhone 拍摄/截图的照片默认为 HEIC，但微信小程序上传时常带 `.jpg` 扩展名与
   `image/jpeg` MIME，形成「看起来是 JPG、实际是 HEIC」的文件。
   原实现按扩展名/MIME 校验后**原样落盘**，而 `cv2.imread` 不支持 HEIC，于是每次都
   报 `Image read Error`，连续失败 3 次后转入「待管理员审批」，只能人工处理；
   管理台 / 小程序也无法预览附件。
   修复：上传前统一转码为 JPEG（见下文「附件格式与 HEIC 转码」）。

8. **`return_reason` 会暴露给小程序，不得写入技术细节**
   该字段经 `app/schemas/sc/sc_ckxs.py` 输出到小程序端。原 `_mark_audit_failure`
   直接把原始异常写进去（如 `Image read Error: /opt/yunshuoa/...`），既泄露服务器
   绝对路径，用户也无法据此自助处理。现由 `_user_facing_failure_reason()` 统一转为
   用户级文案，技术细节仍写入日志。

### 7. 相关常量

| 常量 | 值 | 说明 |
| :--- | :--- | :--- |
| `AUDIT_STATUS_PASSED` | `已蓄水` | 审核通过 |
| `AUDIT_STATUS_REJECTED` | `已拒绝` | 姓名与手机号均未命中 |
| `AUDIT_STATUS_PENDING_REVIEW` | `待管理员审批` | 仅姓名命中，需人工核对 |
| `AUDIT_STATUS_DUPLICATE` | `重复拒绝` | 查重命中，不入 ocrdata/ocrcheck |
| `MAX_AUDIT_RETRIES` | `3` | 连续失败上限，超过转人工 |

> 原 `REJECTED_MAX_AGE_SECONDS` 与 `cleanup_rejected_ckxs()` 已**移除**（2026-09-23）。
> 它们与设计相冲突：会按时间自动删除 `已拒绝` 工单，而删除时机应由提交人的
> 「重新提交」动作决定。

### 8. 「已拒绝」工单的生命周期

`已拒绝` 工单**不会自动删除**，会一直保留，直到提交人在小程序端重新提交：

```
自动审核判为已拒绝 → 写入 return_reason（拒绝原因）
  → 小程序「我的工单」展示 return_reason，提交人据此修正后重新上传
  → POST /sc_ckxs/{row_id}/resubmit   →  resubmit_sc_ckxs()
       ├─ 登记附件清理（与删除同一事务，回滚则文件不删）
       ├─ 还原关联 WiFi 点位：task_status → 任务进行中、清空 finished_at
       ├─ 删除该工单
       └─ 事务提交后物理删除附件；失败文件留在 sc_file_cleanup_queue
          由 file_cleanup_loop 后台补偿重试
```

- 状态校验：仅 `已拒绝` / `已驳回` 可重提，且只能操作本人提交的工单。
- **不加 TTL 自动清理的原因**：若按时间清理，提交人可能尚未看到 `return_reason`
  就失去工单与附件，小程序「重新提交」会直接 404。
- `return_reason` 已通过 `app/schemas/sc/sc_ckxs.py` 暴露给小程序端读取。

### 9. 审核并发与耗时
- 审核循环 **串行单条**处理，间隔 30 秒；积压 N 条约需 `N × 30` 秒
  （积压 975 条约需 **8 小时**）。
- OCR 实例由 `_get_ocr()` 懒加载并**进程内常驻**（模块级 `_ocr_instance`），
  模型占用约 300–400 MB，单次推理约 10 秒（首次含 3–10 秒模型加载）。

### 10. 附件格式与 HEIC 转码

上传附件时统一把 HEIC/HEIF 转码为 JPEG，从源头保证 OCR 可读、前端可预览。

| 项 | 说明 |
| :--- | :--- |
| 实现位置 | `app/common/image_converter.py` |
| 接入点 | `upload_app_imgs()`（现场照片）、`upload_inquiry_comparison()`（问查算比单，仅图片） |
| 识别方式 | ISO-BMFF 魔数：第 5-8 字节为 `ftyp`，第 9-12 字节属于 HEIC/HEIF brand 白名单（`heic`/`heix`/`hevc`/`hevx`/`heim`/`heis`/`hevm`/`hevs`/`mif1`/`msf1`） |
| 转码方式 | `pillow-heif` 注册为 Pillow 的 HEIF opener → `Image.convert("RGB").save(JPEG, quality=92)` |
| 体积控制 | 转码后若超出限制（照片 5MB / 问查算比单 20MB），自动按 quality 92 → 82 → 72 降级重试 |
| 扩展名 | 转码成功后强制改写为 `.jpg`；非 HEIC 文件**原样透传**（不重新编码，不做二次压缩） |
| 允许的上传类型 | 已补充 `image/heic`、`image/heif` MIME 与 `.heic`/`.heif` 扩展名 |

依赖约束（重要）：
```
Pillow==11.0.0          # 项目锁定，OCR 生态版本敏感，勿随意升级
pillow-heif==0.22.0     # 要求 pillow>=10.1.0，与上面兼容
```
> ⚠️ **不要升级 `pillow-heif` 到 1.x** —— 1.x 要求 `pillow>=11.1.0`，会连带把 Pillow
> 升到 12.x，破坏 `pyproject.toml` 的锁定（实测升级后 pengine 装成 Pillow 12.3.0，
> 与 `wxapp-backend` 声明的 `pillow==11.0.0` 冲突）。如需升级须先整体评估 OCR 生态。

### 11. `sc_ckxs.update_time` 的写法陷阱

```python
# ❌ 无效：server_onupdate 只是 SQLAlchemy 的客户端提示，
#         不会生成 MySQL 的 ON UPDATE CURRENT_TIMESTAMP 子句
server_onupdate=text("CURRENT_TIMESTAMP")

# ✅ 有效：ORM 侧显式写入
onupdate=func.now()
```

实测对比（`information_schema.COLUMNS.EXTRA`）：修复前 `sc_ckxs.update_time` 为
`DEFAULT_GENERATED`（无 `on update`），同库 `sc_xcbj` 才是
`DEFAULT_GENERATED on update CURRENT_TIMESTAMP`。后果是 `update_time` 永远等于
`create_time`，OCR 回填状态也不更新，按时间排序/筛选全部失真。

修复采用**双层**策略：
1. ORM：`onupdate=func.now()`（本服务 ORM 写入路径）；
2. DB：`ALTER TABLE ... ON UPDATE CURRENT_TIMESTAMP`
   （见 `migrations/fix_ckxs_update_time_onupdate.sql`，覆盖 Dash 管理台等其他服务的原生 SQL）。

---

## ⚙️ Gunicorn 启动配置（`gunicorn.conf.py`）

### 为什么需要这个文件：`--preload` 的 fork 连接继承问题

服务以 `--preload --workers 8` 启动（目的是让 PaddleOCR 模型只在 master 加载一次，
避免每个 worker 各占 300–400 MB）。但 preload 同时带来一个**连接池陷阱**：

```
master 进程启动
  ├─ import app.core.database → 模块级创建 3 个引擎（shared / biz / workflow）
  ├─ import app.main        → 模块级 create_all() 真正建立 MySQL 连接 ← 池里已有 1 条活连接
  └─ fork × 8 个 worker     → 每个 worker 都继承同一个池（含那条已打开的 socket）
        └─ 多个 worker 用同一条 socket 向 MySQL 发请求 → Broken pipe /
           Lost connection to MySQL server during query → 500
```

**表现**：每次重启后的**首批请求必然失败**，随后各 worker 连接池重建而自愈。
实测 2026-09-23 09:18:03 重启后，09:18:07 / 09:18:19 出现若干 500
（`/sc_qjgl/`、`/sc_xcbj/`、`/sc_ckxs/`）。

> ⚠️ `pool_pre_ping=True`（`app/core/database.py` 已配置）**治不了这个问题** ——
> 它只能探测"连接已断"，而在跨进程共享的 socket 上做 ping 本身就不可靠。

### 修复：`post_fork` 钩子

```python
def post_fork(server, worker):
    for engine in (shared_engine, biz_engine, workflow_engine):
        engine.dispose(close=False)   # 关键：close=False
```

**必须用 `close=False`** —— `close=True` 会在 worker 中关闭那条与 master
及其他 worker **共享**的 socket，反而打断它们。`close=False` 只把连接池整体替换掉，
让本进程后续建立属于自己的连接。

`manage_services.sh` 与 `start.sh` 都在 `Functions_web/backend/` 目录下启动 gunicorn，
因此 `gunicorn.conf.py` 会被**自动加载**，两条启动路径同时生效。

### 受控实验结果

模拟 master 建立连接后 fork 8 个子进程并发查询：

| 组 | 处理方式 | 失败数 |
| :--- | :--- | ---: |
| A | 不处理继承的连接池（修复前） | **2 / 8** |
| B | `dispose(close=False)`（修复后） | **0 / 8** |

启动后可在 `gunicorn_error.log` 中确认钩子生效（应有 8 条）：

```
[INFO] post_fork: 已丢弃继承的数据库连接池 (worker pid=...)
```

---

## 🔍 弃降（sc_qjgl）现场照片 OCR 自动审核

> 与蓄水同源但**逻辑独立**，实现于 `app/services/ai/qjgl_ocr_service.py`。
> 调度上**先蓄水、后弃降**：同一个线程串行执行，共用 OCR 实例
> （模型常驻 300–400 MB 且非线程安全，故不并发）。

### 1. 现场照片的形态

弃降的现场照片常把**身份证 + 话费账单 + 问查算比单**拍在**同一张图**内
（实测 `id=236` 一张图同时含身份证与账单）。`image_paths` 是 **JSON 数组**，
单条工单可能有 1–9 张图，审核时**逐张 OCR 并合并全部文本**。

> 表内**没有**单独的身份证字段，`xcx_data/sc/qjgl/sfz/` 目录为空（身份证不单独存储）。

### 2. 判定表

先看手机号（`local_number` 本网 + `remote_number` 异网，任一命中即可），
再看身份证：

| 手机号 | 身份证号 | 姓名 | 判定 |
| :---: | :---: | :---: | :--- |
| ❌ | 任意 | 任意 | `已拒绝` |
| ✅ | 未识别到 | 任意 | `待管理员审批` |
| ✅ | ✅ | 任意 | **`已弃降`**（不管姓名） |
| ✅ | ❌ | ✅ | `待管理员审批` |
| ✅ | ❌ | ❌ | `已拒绝` |

- **手机号不一致 → 直接拒绝**（最高优先级）
- **未识别到身份证 → 转人工**（可能没拍或拍不清）
- **身份证号命中 → 直接通过**，不再看姓名
- **身份证号不符但姓名相符 → 转人工**（可能是录入错误或 OCR 误差）
- **身份证号与姓名都不符 → 直接拒绝**

### 3. 关键实现

| 能力 | 实现 |
| :--- | :--- |
| 身份证识别 | `detect_id_card()` —— 匹配 `居民身份证`／`公民身份号码`／`签发机关` 等特征词 |
| 身份证号提取 | `extract_id_numbers()` —— 正则 `\d{17}[\dXx]`（去空格后大写比对） |
| 姓名匹配 | 复用蓄水的 `_name_matches()`（支持打码降级，如 `张**`） |
| 手机号匹配 | 复用蓄水的 `_phone_matches()`（支持打码降级，取前 3 + 后 4） |
| 多图合并 | `_image_paths_of()` 用 `sc_file_cleanup.parse_image_paths()` 解析 JSON 数组 |
| 失败兜底 | `MAX_AUDIT_RETRIES = 3`，连续失败转人工，避免坏记录永久阻塞队列 |
| WiFi 同步 | 靠 `sc_qjgl_service` 的 `before_update` ORM 事件自动完成（无独立同步函数） |

### 4. 实测验证

判定表单元测试 **5/5 通过**。真实图片（`id=236`，7 张图，含身份证复合图）：

```
表单: 客户=张三  身份证号=110101199001011234  remote=13800000000
图中: 身份证=李四/110101199001011234  手机号=13800000000
→ 手机号命中 ✅  身份证已识别 ✅  身份证号 ❌  姓名 ❌
→ 判定: 已拒绝（符合判定表）
```

> ⚠️ 该工单当时已是 `已弃降`（人工通过），因审核只取 `待处理` 记录，**不会被追溯改判**。

---

## ⚡ 性能优化说明

1.  **多进程并发**: 通过 Gunicorn 部署，每个核心分配 2 个工作进程，能够同时处理数千个并发连接。
2.  **数据库池化**: 在 `app/core/database.py` 中配置了连接池（Pool Size: 20, Max Overflow: 40），有效解决高频数据库读写瓶颈。
3.  **智能缓存**:
    - 路由 `remuneration.py` 中的统计和查询接口已集成 `@cache(expire=60)`。
    - 相同的查询请求在 60 秒内将直接从 Redis 返回，响应时间缩短至毫秒级。
4.  **响应压缩**: Nginx 开启了 Gzip 压缩，显著减少大数据量传输时的带宽占用。

## 📝 开发者备注

- **Python 环境**: `/opt/conda/envs/yunshuoa`
- **API 文档 (Swagger)**: 为了安全性，生产环境已关闭 OpenAPI/Swagger 文档预览。
- **安全性**: 
  - 后端服务仅绑定在 `127.0.0.1`，必须通过 Nginx 反向代理访问。
  - Redis 仅本地监听，严禁外部直连。
  - 全局中间件强制 Token 校验（除公开路由外）。
  - 已启用全站 HTTPS，所有 HTTP 请求会自动重定向。
