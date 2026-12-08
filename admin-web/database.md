# 市场（SC）业务数据库表结构

> 本文档从主文档 `database.md` 拆分而来，仅包含市场业务域（SC）相关的数据库表。
> 通用架构（双库模式）、共享管理表（`sys_*`）、工作流表（`wf_*`）等请参见 [主文档](../database.md)。
> 所有 SC 表均属于 **业务库（`biz_CoreData`）**。
>
> **关联项目**: 前端工作台 `dash-fastapi-frontend-sc`，部署于 `https://www.example.com/dash/sc-center/`。
>
> **2026-11-07 补充**：新增 `sc_ljsj`、`sc_qzsj`、`sc_collection_file`、`sc_collection_file_bind`、
> `sc_collection_idempotency`、`sc_collection_receipt_seq` 六张表，建表来源为
> `data/db_migration/2026-10-28_create_sc_ljsj_sc_qzsj.sql`。
>
> **2026-11-19 更新**：表结构无变化，仅接口权限从「一个模块一条权限」细化为「一个三级选项卡一条权限」。
> 权限载体记录写在系统库 `sys_AppData` 的 `sys_func_menu` / `sys_role_menu`，注册入口为
> Dash 后端 `config/menu_registry.py`；接口校验见 `module_admin/aspect/scope_perm_auth.py`。
> 详细对照见 `fastapi.md` §13。

---

## 表名: `sc_ckxs`

> **所属数据库**: `biz_CoreData`（业务库）

触客蓄水信息登记表（功能管理-触客蓄水信息登记），用于管理现场触客登记、关键人信息、
工单状态流转及 WiFi 点位关联。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER | 主键ID，自增 |
| work_order_no | VARCHAR(100) | 工单号，UNIQUE |
| contact_phone | VARCHAR(20) | 关键人手机号 |
| contact_name | VARCHAR(100) | 关键人姓名 |
| contact_address | VARCHAR(255) | 关键人住址 |
| unit_door_number | VARCHAR(255) | 具体单元门牌号 |
| number_attribution | VARCHAR(100) | 号码归属 |
| package_tier | VARCHAR(100) | 套餐档次 |
| actual_consumption | DECIMAL(10,2) | 实际消费 |
| broadband_member_count | INTEGER | 宽带成员数，默认 0 |
| next_appointment_time | DATETIME | 预约下次办理时间 |
| appointment_package_remark | TEXT | 备注预约套餐 |
| app_imgs_path | VARCHAR(500) | APP图片路径 |
| inquiry_comparison_path | VARCHAR(500) | 问查算比单路径 |
| supplementary_info | TEXT | 补充信息 |
| new_customer_intent | VARCHAR(500) | 新增客户意向 |
| work_order_status | VARCHAR(50) | 工单状态 |
| reviewer_name | VARCHAR(100) | 审核人员（审核通过/拒绝时的操作人：管理台为当前登录管理员姓名，小程序自动审核为「系统审核」；状态改回「待处理/进行中/已完结」时置空；历史数据为 NULL） |
| submitter_name | VARCHAR(100) | 提交人姓名（用户快照） |
| submitter_phone | VARCHAR(20) | 提交人手机号（用户快照） |
| wifi_data_id | BIGINT | 关联 `sc_wifi_data.id` |
| wifi_operator | VARCHAR(100) | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WIFI运营商 |
| longitude | DOUBLE | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，wifi设备经度 |
| latitude | DOUBLE | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，wifi设备纬度 |
| grid_id | VARCHAR(50) | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，所属自然村CH端质差分析 |
| micro_grid_id | VARCHAR(50) | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WIFI设备覆盖分析 |
| create_time | DATETIME | 创建时间 |
| update_time | DATETIME | 更新时间 |

### API 端点

#### Dash-FastAPI-Admin（管理后台 CRUD）

| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_ckxs/list` | 场景化 `system:sc_ckxs:list` / 非场景化 `system:sc_non_scenario_ckxs:list` | 分页查询（支持 keyword/submitter_phone/work_order_status/`wifi_scope` 筛选） |
| GET | `/api/sc/system/sc_ckxs/{row_id}` | 按记录归属：`system:sc_ckxs:query` 或 `system:sc_non_scenario_ckxs:query` | 获取单条记录 |
| POST | `/api/sc/system/sc_ckxs` | 按新记录归属：`system:sc_ckxs:add` 或 `system:sc_non_scenario_ckxs:add` | 新增记录（含 WiFi 冗余字段自动回填） |
| PUT | `/api/sc/system/sc_ckxs/{row_id}` | 按原记录归属：`system:sc_ckxs:edit` 或 `system:sc_non_scenario_ckxs:edit` | 更新记录（含工单状态同步 + WiFi 冗余字段自动回填） |
| DELETE | `/api/sc/system/sc_ckxs/{ids}` | 逐条按记录归属：`system:sc_ckxs:remove` 或 `system:sc_non_scenario_ckxs:remove` | 批量删除（逗号分隔） |

> 场景化/非场景化的判定依据是记录 `wifi_data_id` 是否为空：非空=场景化，空=非场景化。
> 列表传 `wifi_scope=scenario|nonScenario` 时校验对应权限并只返回该范围数据；不传则按当前账号实际权限自动收窄。

#### Functions_web（小程序后台 / 文件上传下载）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/sc_ckxs/` | 小程序提交登记 |
| PUT | `/sc_ckxs/{row_id}` | 修改登记（含工单状态同步） |
| POST | `/sc_ckxs/auto-audit` | OCR 自动审核 |
| GET | `/sc_ckxs/files/...` | 双密钥鉴权文件下载（视频/问查算比单） |
| POST | `/sc_ckxs/upload/...` | 文件上传 |

### 业务说明

- 2026-07 新增模块，同时对接 Dash-FastAPI-Admin 管理后台和 Functions_web 小程序后台。
- `submitter_name` / `submitter_phone` 为提交时的用户快照，删除用户后业务数据不丢失。支持 `UserChangedEvent` 事件监听——当用户姓名或手机号变更时，自动同步更新匹配的 `sc_ckxs` 记录。
- `wifi_data_id` 关联 `sc_wifi_data.id`，工单状态变更时自动同步 WiFi 任务状态（见 [CKXS 工单状态同步](#sc-ckxs-wifi-sync)）。
- **WiFi 冗余字段**：当传入 `wifi_data_id` 时，后端通过 `_populate_wifi_fields()` 自动从 `sc_wifi_data` 表查询并回填 `wifi_operator`、`longitude`、`latitude`、`grid_id`、`micro_grid_id` 5 个字段。使用 `setdefault` 语义——仅当字段未显式传入时才自动填充，允许手动覆盖。

### CKXS 工单状态 → WiFi 任务状态同步 {#sc-ckxs-wifi-sync}

关联关系：`sc_ckxs.wifi_data_id` = `sc_wifi_data.id`

| CKXS `work_order_status` | → WiFi `task_status` |
| :--- | :--- |
| `已蓄水` | `已蓄水` |
| `待处理` / `待管理员审批` / `已拒绝` / 其他 | `任务进行中` |

触发时机：
- Dash-FastAPI-Admin: 新增记录时若带有 `wifi_data_id`，事务内同步
- Dash-FastAPI-Admin: `PUT /api/sc/system/sc_ckxs/{row_id}` 修改 `work_order_status` 时（事务内同步）
- Functions_web: `PUT /sc_ckxs/{row_id}` 修改 `work_order_status` 时（事务内同步）
- Functions_web: `POST /sc_ckxs/auto-audit` OCR 自动审核后（事务内同步）


---

## 表名: `sc_qjgl`

> **所属数据库**: `biz_CoreData`（业务库）

弃降管理登记表（功能管理-弃降管理），用于管理本网/异网号码、客户身份信息、
现场影像资料、工单状态流转及 WiFi 点位关联。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER | 主键ID，自增 |
| work_order_no | VARCHAR(100) | 工单号，UNIQUE |
| local_number | VARCHAR(20) | 本网号码 |
| submitter_name | VARCHAR(100) | 提交人姓名 |
| submitter_phone | VARCHAR(20) | 提交人联系方式 |
| remote_number | VARCHAR(20) | 异网号码 |
| remote_attribution | VARCHAR(100) | 异网归属（异网运营商/区域） |
| handling_entity | VARCHAR(100) | 办理主体 |
| customer_name | VARCHAR(100) | 客户姓名 |
| id_number | VARCHAR(18) | 身份证号 |
| address | VARCHAR(255) | 住址 |
| gender | VARCHAR(10) | 性别 |
| ethnicity | VARCHAR(50) | 民族 |
| work_order_status | VARCHAR(50) | 工单状态 |
| reviewer_name | VARCHAR(100) | 审核人员（审核通过/拒绝时的操作人：管理台为当前登录管理员姓名，小程序自动审核为「系统审核」；状态改回「待处理/进行中/已完结」时置空；历史数据为 NULL） |
| video_path | VARCHAR(500) | 上传视频路径（相对URL） |
| image_paths | TEXT | 上传现场照片路径（JSON数组URL列表） |
| supplementary_info | TEXT | 补充信息 |
| new_customer_intent | VARCHAR(500) | 新增客户意向 |
| wifi_data_id | BIGINT | 关联 `sc_wifi_data.id` |
| wifi_operator | VARCHAR(100) | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WIFI运营商 |
| longitude | DOUBLE | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，wifi设备经度 |
| latitude | DOUBLE | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，wifi设备纬度 |
| grid_id | VARCHAR(50) | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，所属自然村CH端质差分析 |
| micro_grid_id | VARCHAR(50) | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WIFI设备覆盖分析 |
| create_time | DATETIME | 创建时间 |
| update_time | DATETIME | 更新时间 |

### API 端点

#### Dash-FastAPI-Admin（管理后台 CRUD）

| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_qjgl/list` | 场景化 `system:sc_qjgl:list` / 非场景化 `system:sc_non_scenario_qjgl:list` | 分页查询（支持 keyword/submitter_phone/work_order_status/`wifi_scope` 筛选） |
| GET | `/api/sc/system/sc_qjgl/{row_id}` | 按记录归属：`system:sc_qjgl:query` 或 `system:sc_non_scenario_qjgl:query` | 获取单条记录 |
| POST | `/api/sc/system/sc_qjgl` | 按新记录归属：`system:sc_qjgl:add` 或 `system:sc_non_scenario_qjgl:add` | 新增记录（含 WiFi 冗余字段自动回填） |
| PUT | `/api/sc/system/sc_qjgl/{row_id}` | 按原记录归属：`system:sc_qjgl:edit` 或 `system:sc_non_scenario_qjgl:edit` | 更新记录（含 WiFi 冗余字段自动回填） |
| DELETE | `/api/sc/system/sc_qjgl/{ids}` | 逐条按记录归属：`system:sc_qjgl:remove` 或 `system:sc_non_scenario_qjgl:remove` | 批量删除（逗号分隔） |

> 场景化/非场景化判定与范围过滤规则同 `sc_ckxs`。

#### Functions_web（小程序后台 / 文件上传下载）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/sc_qjgl/` | 小程序提交登记 |
| PUT | `/sc_qjgl/{row_id}` | 修改登记 |
| GET | `/sc_qjgl/files/...` | 文件下载（视频/图片） |
| POST | `/sc_qjgl/upload/...` | 文件上传 |
| POST | `/sc_qjgl/idcard-recognize` | 身份证 OCR 识别 |

### 业务说明

- 2026-07 新增模块，同时对接 Dash-FastAPI-Admin 管理后台和 Functions_web 小程序后台。
- `submitter_name` / `submitter_phone` 为提交时的用户快照，删除用户后业务数据不丢失。
- `wifi_data_id` 关联 `sc_wifi_data.id`，用于 WiFi 点位关联。
- **WiFi 冗余字段**：当传入 `wifi_data_id` 时，后端通过 `_populate_wifi_fields()` 自动从 `sc_wifi_data` 表查询并回填 `wifi_operator`、`longitude`、`latitude`、`grid_id`、`micro_grid_id` 5 个字段。使用 `setdefault` 语义——仅当字段未显式传入时才自动填充，允许手动覆盖。
- `image_paths` 存储 JSON 数组格式的图片 URL 列表。
- 支持身份证 OCR 识别（对接 Ecloud 平台，HMAC-SHA256 签名）。
- 支持 Excel 批量导入（通过 `create_sc_qjgl()` DAO 方法，按 `work_order_no` 去重）和流式导出。

---

## 表名: `sc_xcbj`

> **所属数据库**: `biz_CoreData`（业务库）

客户信息登记表（功能管理-客户信息管理），用于管理客户基础信息、WiFi 点位关联。
列表接口通过 LEFT JOIN `sc_wifi_data` 一次性返回关联 WiFi 信息，避免 N+1 查询。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INTEGER | 主键ID，自增 |
| customer_name | VARCHAR(100) | 客户姓名，NOT NULL |
| phone_number | VARCHAR(20) | 电话号码，NOT NULL |
| wifi_data_id | BIGINT | 关联 `sc_wifi_data.id`，索引字段 |
| site_address | VARCHAR(255) | 点位地址 |
| create_time | DATETIME | 创建时间 |
| update_time | DATETIME | 更新时间 |

### API 端点

#### Dash-FastAPI-Admin（管理后台 CRUD）

| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_xcbj/list` | `system:sc_xcbj:list` | 分页查询（LEFT JOIN sc_wifi_data，支持 keyword 筛选） |
| GET | `/api/sc/system/sc_xcbj/{row_id}` | `system:sc_xcbj:query` | 获取单条记录 |
| POST | `/api/sc/system/sc_xcbj` | `system:sc_xcbj:add` | 新增记录 |
| PUT | `/api/sc/system/sc_xcbj/{row_id}` | `system:sc_xcbj:edit` | 更新记录 |
| DELETE | `/api/sc/system/sc_xcbj/{ids}` | `system:sc_xcbj:remove` | 批量删除（逗号分隔） |

#### Functions_web（小程序后台）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/sc_xcbj/` | 小程序提交登记 |
| PUT | `/sc_xcbj/{row_id}` | 修改登记 |

### 业务说明

- 2026-07 新增模块，同时对接 Dash-FastAPI-Admin 管理后台和 Functions_web 小程序后台。
- `customer_name` 和 `phone_number` 为必填字段（NOT NULL）。
- `wifi_data_id` 关联 `sc_wifi_data.id`，用于 WiFi 点位关联。
- **列表接口 LEFT JOIN**：查询时通过 `LEFT JOIN sc_wifi_data` 返回关联的 WiFi 信息字段（`wifi_district`、`wifi_service_center`、`wifi_operator`、`wifi_village_id`），COUNT 查询仅命中主表以避免 MySQL 派生表物化开销。
- **请求去重**：前端 `XcbjApi` 支持在途请求去重，避免重复提交。
- **性能监控**：控制器使用 `RequestTimer` 添加 `Server-Timing` 和 `X-Request-ID` 响应头。
- 支持 Excel 导出功能（含 WiFi JOIN 字段）。

---

## 表名: `sc_wifi_tasklist`

> **所属数据库**: `biz_CoreData`（业务库）

WiFi任务列表表（功能管理-WiFi任务列表管理），用于管理WiFi采集任务的分配、坐标配置
与状态流转。

### 字段结构
| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT | 主键ID，自增 |
| created_at | DATETIME | 创建时间，默认当前时间 |
| updated_at | DATETIME | 更新时间，自动更新 |
| task_name | VARCHAR(50) | 任务名称，NOT NULL |
| point_count | BIGINT | 点位数量，NOT NULL |
| polygon_coords | TEXT | 多边形坐标（JSON格式），NOT NULL |
| point_coords | TEXT | 点位坐标（JSON格式），NOT NULL |
| assigned_user_name | VARCHAR(50) | 指派人姓名 |
| assigned_user_phone | VARCHAR(20) | 指派人电话 |
| assigned_user_account | VARCHAR(50) | 指派人账号 |
| created_by_name | VARCHAR(50) | 创建人姓名（新增任务时由服务端按登录用户自动填充） |
| created_by_phone | VARCHAR(20) | 创建人联系方式（新增任务时由服务端按登录用户自动填充） |
| service_center | VARCHAR(100) | 服务中心 |
| status | VARCHAR(20) | 任务状态，NOT NULL，默认"待处理" |
| finished_at | DATETIME | 完成时间 |

### API 端点（Dash-FastAPI-Admin）
| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_wifi_tasklist/list` | `system:sc_wifi_tasklist:list` | 分页查询（支持 task_name/status/service_center/assigned_user_account 筛选） |
| GET | `/api/sc/system/sc_wifi_tasklist/{row_id}` | `system:sc_wifi_tasklist:query` | 获取单条记录 |
| POST | `/api/sc/system/sc_wifi_tasklist` | `system:sc_wifi_tasklist:add` | 新增记录 |
| PUT | `/api/sc/system/sc_wifi_tasklist/{row_id}` | `system:sc_wifi_tasklist:edit` | 更新记录 |
| DELETE | `/api/sc/system/sc_wifi_tasklist/{ids}` | `system:sc_wifi_tasklist:remove` | 批量删除（逗号分隔） |
| GET | `/api/sc/system/sc_wifi_tasklist/{task_id}/wifi-data` | `system:sc_wifi_tasklist:query` | 获取任务下所有点位的 WiFi 数据 |

### 业务说明
- 2026-07 新增模块，基于 Dash-FastAPI-Admin 后台管理框架。
- 新增任务时默认 `status="待处理"`。
- 新增/编辑接口支持 `created_by_name`、`created_by_phone` 字段；新增时未传这两个字段，服务端会自动按当前登录用户填充（姓名取真实姓名→昵称→账号，联系方式取手机号）。
- `polygon_coords` 和 `point_coords` 存储 JSON 格式的坐标数据，数据量可能较大。
- `GET /{task_id}/wifi-data` 解析 `point_coords` 中的点位 ID 列表，批量查询 `sc_wifi_data`，返回完整 41 字段数据（含 `ckxs_work_order_status` 扩展字段，由 Functions_web 小程序接口提供）。
- 支持 Excel 导出功能。

---

## 表名: `sc_wifi_data`

> **所属数据库**: `biz_CoreData`（业务库）

WiFi采样数据表（功能管理-WiFi数据管理），用于存储WiFi信号采样的详细统计数据，包
含设备连接、信号强度、宽带号码归属、时段采样等字段（共 41 个活跃字段 + 8 个废弃字段）。

### 字段结构
| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT | 主键ID，自增 |
| created_at | DATETIME | 创建时间，默认当前时间 |
| updated_at | DATETIME | 更新时间，自动更新 |
| date | DATE | 日期，NOT NULL，索引字段 |
| city | VARCHAR(100) | 地市，NOT NULL，索引字段 |
| district | VARCHAR(100) | 区县，NOT NULL |
| service_center | VARCHAR(100) | 服务中心，NOT NULL |
| market_grid | VARCHAR(100) | 市场网格（可空） |
| wifi_mac | VARCHAR(200) | WiFi Mac，NOT NULL，索引字段 |
| wifi_operator | VARCHAR(100) | WIFI运营商，NOT NULL |
| longitude | DOUBLE | wifi设备经度 |
| latitude | DOUBLE | wifi设备纬度 |
| building_id | VARCHAR(50) | 归属楼宇ID |
| property_id | VARCHAR(50) | 归属物业点ID |
| village_id | VARCHAR(50) | 归属自然村ID |
| grid_id | VARCHAR(50) | 所属自然村CH端质差分析 |
| micro_grid_id | VARCHAR(50) | WIFI设备覆盖分析 |
| connected_devices | BIGINT | 连接手机数 |
| strongest_signal | DOUBLE | 最强WIFI信号强度（dBm） |
| total_samples | BIGINT | WIFI总采样点 |
| poor_samples | BIGINT | WIFI质差采样点(-70) |
| poor_sample_ratio | DOUBLE | WIFI质差采样点占比(-70) |
| my_broadband_other_number | BIGINT | 我宽异号数数 |
| other_broadband_my_number | BIGINT | 异宽我号数数 |
| my_broadband_my_number | BIGINT | 我宽我号数数 |
| other_broadband_other_number | BIGINT | 异宽异号数数 |
| samples_8_13 | BIGINT | WIFI采样点数(8~13点) |
| samples_13_18 | BIGINT | WIFI采样点数(13~18点) |
| samples_18_23 | BIGINT | WIFI采样点数(18~23点) |
| samples_other | BIGINT | WIFI采样点数(其他时段) |
| sample_ratio_8_13 | DOUBLE | WIFI采样点占比(8~13点) |
| sample_ratio_13_18 | DOUBLE | WIFI采样点占比(13~18点) |
| sample_ratio_18_23 | DOUBLE | WIFI采样点占比(18~23点) |
| sample_ratio_other | DOUBLE | WIFI采样点占比(其他时段) |
| samples_8_12 | BIGINT | ⚠️ 废弃 — WIFI采样点数(8~12点)，API 不返回 |
| samples_12_18 | BIGINT | ⚠️ 废弃 — WIFI采样点数(12~18点)，API 不返回 |
| samples_18_24 | BIGINT | ⚠️ 废弃 — WIFI采样点数(18~24点)，API 不返回 |
| samples_0_8 | BIGINT | ⚠️ 废弃 — WIFI采样点数(0~8点)，API 不返回 |
| sample_ratio_8_12 | DOUBLE | ⚠️ 废弃 — WIFI采样点占比(8~12点)，API 不返回 |
| sample_ratio_12_18 | DOUBLE | ⚠️ 废弃 — WIFI采样点占比(12~18点)，API 不返回 |
| sample_ratio_18_24 | DOUBLE | ⚠️ 废弃 — WIFI采样点占比(18~24点)，API 不返回 |
| sample_ratio_0_8 | DOUBLE | ⚠️ 废弃 — WIFI采样点占比(0~8点)，API 不返回 |
| concentration_period | VARCHAR(20) | WIFI用户集中时段 |
| concentration_days_8_13 | BIGINT | WIFI用户集中天数(8~13点) |
| concentration_days_13_18 | BIGINT | WIFI用户集中天数(13~18点) |
| concentration_days_18_23 | BIGINT | WIFI用户集中天数(18~23点) |
| concentration_days_other | BIGINT | WIFI用户集中天数(其他时段) |
| task_status | VARCHAR(20) | 任务状态，NOT NULL，默认"待处理" |
| finished_at | DATETIME | 完成时间 |

### API 端点（Dash-FastAPI-Admin）
| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_wifi_data/list` | `system:sc_wifi_data:list` | 分页查询（Redis 缓存，TTL 5 分钟；支持 city/district/service_center/wifi_mac/wifi_operator/task_status/date/force_refresh 筛选） |
| GET | `/api/sc/system/sc_wifi_data/sync-meta` | `system:sc_wifi_data:list` | 缓存校验元数据（不走 Redis，实时库查；支持 city/district 过滤） |
| GET | `/api/sc/system/sc_wifi_data/{row_id}` | `system:sc_wifi_data:query` | 获取单条记录 |
| POST | `/api/sc/system/sc_wifi_data` | `system:sc_wifi_data:add` | 新增记录 |
| PUT | `/api/sc/system/sc_wifi_data/{row_id}` | `system:sc_wifi_data:edit` | 更新记录 |
| DELETE | `/api/sc/system/sc_wifi_data/{ids}` | `system:sc_wifi_data:remove` | 批量删除（逗号分隔） |
| POST | `/api/sc/system/sc_wifi_data/cache/clear` | `system:sc_wifi_data:edit` | 手动清理 Redis 缓存（不修改数据库） |

### 业务说明
- 2026-07 新增模块，基于 Dash-FastAPI-Admin 后台管理框架。
- ⚠️ 2026-07-14 字段更新：时段划分从 `8~12/12~18/18~24/0~8` 迁移至 `8~13/13~18/18~23/其他`，新增 4 个 `concentration_days_*` 字段。旧字段（8 个）保留但已废弃，API 不再返回。
- 新增记录时默认 `task_status="待处理"`。
- `wifi_mac`、`city`、`date` 字段已建立索引，优化查询性能。
- `task_status` 由 Dash-FastAPI-Admin 管理端和 Functions_web 小程序后台在 CKXS 工单状态变更时自动同步。
- **Redis 缓存**：分页查询启用 Redis 缓存，键前缀 `sc_wifi:list:v1`，TTL 5 分钟。写操作（新增/修改/删除）在事务提交后自动 `SCAN` 清除所有相关缓存。
- **`force_refresh` 参数**：`true` 时跳过 Redis 直接查库，并用结果更新缓存。
- **`sync-meta` 接口**：返回 `total`/`max_id`/`max_updated_at` 摘要，供前端 IndexedDB 缓存校验，不走 Redis。
- **业务权限过滤**：非管理员用户按所属分公司区县自动过滤数据（`GetBusinessScope()` 依赖）。
- **延迟连接优化**：分页查询使用子查询先选 ID（纯索引扫描），再回表取完整行。
- 支持 Excel 导出功能（45 列活跃数据 + 4 列集中天数）。

---

## 表名: `sc_ljsj`

> **所属数据库**: `biz_CoreData`（业务库）
>
> **建表来源**: `data/db_migration/2026-10-28_create_sc_ljsj_sc_qzsj.sql`

蓝军收集主表。小程序端提交原始记录，Dash 管理端提供列表 / 详情 / 代建 / 编辑 / 审查 / 删除（物理删除）/ 导出。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INT | 主键ID，自增 |
| receipt_no | VARCHAR(32) | 工单编号 `sc_lgsj_YYYYMMDDHHmmssNN`，UNIQUE，服务端生成 |
| info_type | VARCHAR(32) | 信息类型：`作战类`/`通报类`/`政策类`/`基础信息类`/`网络类` |
| info_name | VARCHAR(100) | 信息名称 |
| info_brief | TEXT | 信息简述 |
| attachment_paths | TEXT | **附件冗余快照** — JSON 数组，元素含 `file_id`/`name`/`path`/`file_type`/`mime_type`/`size`/`category`；由绑定关系生成，同事务回写 |
| status | VARCHAR(20) | 状态 `submitted`/`reviewed`，默认 `submitted` |
| created_by | INT | 提交人用户ID |
| created_by_name | VARCHAR(50) | 提交人姓名快照 |
| created_by_phone | VARCHAR(20) | 提交人手机号快照 |
| branch_name | VARCHAR(255) | **所属部门** — 提交人所属 4 级部门树全路径（如 `遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心`），创建时按手机号自动反查 `sys_dept.dept_full_name` 填充 |
| submitted_at | DATETIME | 提交时间（Asia/Shanghai） |
| reviewed_by | INT | 审查人用户ID |
| reviewed_by_name | VARCHAR(50) | 审查人姓名快照 |
| reviewed_at | DATETIME | 审查时间 |
| review_remark | TEXT | 审查备注 |
| deleted_at | DATETIME | 保留字段 — 删除已改为物理删除，此列不再写入，恒为 `NULL` |
| created_at | DATETIME | 创建时间 |
| updated_at | DATETIME | 更新时间（自动更新） |

### 索引

| 索引名 | 列 | 用途 |
| --- | --- | --- |
| `uk_sc_ljsj_receipt_no` | `receipt_no` | 工单编号唯一 |
| `ix_sc_ljsj_creator_submitted` | `created_by, submitted_at, id` | 按提交人查询 + 排序 |
| `ix_sc_ljsj_status_submitted` | `status, submitted_at, id` | 状态筛选 + 排序 |
| `ix_sc_ljsj_info_type` | `info_type` | 类型筛选 |
| `ix_sc_ljsj_submitted_at` | `submitted_at` | 时间范围过滤 |
| `ix_sc_ljsj_deleted_at` | `deleted_at` | 保留索引 — 物理删除后无实际筛选价值 |
| `ix_sc_ljsj_branch_name` | `branch_name` | 按所属部门筛选 |

### API 端点

#### Dash-FastAPI-Admin（管理端）

| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_ljsj/list` | `system:sc_ljsj:list` | 分页查询（keyword/status/info_type/created_by/begin_time/end_time） |
| GET | `/api/sc/system/sc_ljsj/{row_id}` | `system:sc_ljsj:query` | 详情（含附件元信息） |
| POST | `/api/sc/system/sc_ljsj` | `system:sc_ljsj:add` | 管理员代建记录 |
| PUT | `/api/sc/system/sc_ljsj/{row_id}` | `system:sc_ljsj:edit` | 局部更新（`attachment_file_ids` 整体替换绑定） |
| POST | `/api/sc/system/sc_ljsj/{row_id}/review` | `system:sc_ljsj:edit` | 标记已审查 / 退回未审查 |
| DELETE | `/api/sc/system/sc_ljsj/{ids}` | `system:sc_ljsj:remove` | **物理删除**（逗号分隔，**同时回收绑定附件**） |
| POST | `/api/sc/system/sc_ljsj/export` | `system:sc_ljsj:list` | 导出 Excel |

#### Functions_web（小程序端 / 附件）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/sc_ljsj/` | 小程序提交（需 `X-Idempotency-Key`） |
| GET | `/sc_ljsj/` | 本人列表 |
| GET | `/sc_ljsj/{record_id}` | 本人详情 |
| PUT | `/sc_ljsj/{record_id}` | 本人更新 |
| DELETE | `/sc_ljsj/{record_id}` | 本人**物理删除**（**同时回收绑定附件**） |
| POST | `/sc_collection/files/upload` | 上传附件（`category=intel`） |

### 业务说明

- 2026-10 新增模块，Dash 管理端与 Functions_web 小程序端共用同一批业务表。
- `receipt_no` 由 `sc_collection_receipt_seq` 行锁 + 唯一约束保证多进程唯一，序号最少 4 位。
- **删除语义**：管理端与本人删除均为**物理删除**（`DELETE` 行，不可恢复）；工单编号由独立计数器分配，删除记录不会导致编号复用。`deleted_at` 列保留但不再写入。
- 业务时间统一 `Asia/Shanghai`；`submitted_at` 由服务端生成，返回 `YYYY-MM-DD HH:mm:ss`。
- **所属部门（`branch_name`）**：创建记录时服务端按提交人手机号（`sys_user.phonenumber`）JOIN `sys_dept` 反查 `dept_full_name`，写入 4 级部门树全路径。小程序提交与管理端代建均自动填充，客户端不可指定；反查失败则留空，不阻断创建。历史记录已由 `data/db_migration/2026-11-07_add_sc_ljsj_branch_name.sql` 按 `created_by` 回填。
- 附件通过 `sc_collection_file_bind` 关联；`attachment_paths` 是冗余快照，供列表/详情在附件聚合为空时回退渲染。
- 蓝军附件规则：总数 ≤10、图片 ≤9、文档 ≤5，**禁止视频**；单张图片 ≤10 MiB、单个文档 ≤20 MiB。

---

## 表名: `sc_qzsj`

> **所属数据库**: `biz_CoreData`（业务库）
>
> **建表来源**: `data/db_migration/2026-10-28_create_sc_ljsj_sc_qzsj.sql`

取证收集主表。宣传（`propaganda`）/ 办理（`handling`）/ 违规（`violation`）三类共用，按 `type` 区分。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INT | 主键ID，自增 |
| receipt_no | VARCHAR(32) | 工单编号 `sc_qzsj_YYYYMMDDHHmmssNN`，UNIQUE |
| type | VARCHAR(16) | `propaganda` / `handling` / `violation` |
| collected_at | DATETIME | 取证时间（Asia/Shanghai） |
| category | VARCHAR(32) | 宣传类别（号卡/融合宽带等，可自定义）— 仅宣传取证 |
| location | VARCHAR(100) | 取证地点 — 宣传取证必填 |
| feedback | TEXT | 现场反馈（可选） |
| reported_from | VARCHAR(8) | 举报来源 `DX`/`LT` — 办理/违规 |
| report_type | VARCHAR(32) | 举报类型（预设或自定义）— 办理/违规 |
| appeal_number | VARCHAR(32) | 申诉号码（按字符串保存）— 办理/违规 |
| report_problem | TEXT | 举报问题说明 — 办理/违规 |
| evidence_point | TEXT | 凭证定位要点 — 办理/违规 |
| related_clause | TEXT | 相关条例原文（中文分号连接）— 仅办理取证 |
| attachment_paths | TEXT | **附件冗余快照** — JSON 数组，结构同 `sc_ljsj` |
| status | VARCHAR(20) | 状态 `submitted`/`reviewed`，默认 `submitted` |
| created_by | INT | 提交人用户ID |
| created_by_name | VARCHAR(50) | 提交人姓名快照 |
| created_by_phone | VARCHAR(20) | 提交人手机号快照 |
| branch_name | VARCHAR(255) | **所属部门** — 提交人所属 4 级部门树全路径（如 `遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心`），创建时按手机号自动反查 `sys_dept.dept_full_name` 填充 |
| submitted_at | DATETIME | 提交时间 |
| reviewed_by | INT | 审查人用户ID |
| reviewed_by_name | VARCHAR(50) | 审查人姓名快照 |
| reviewed_at | DATETIME | 审查时间 |
| review_remark | TEXT | 审查备注 |
| deleted_at | DATETIME | 保留字段 — 删除已改为物理删除，此列不再写入，恒为 `NULL` |
| created_at | DATETIME | 创建时间 |
| updated_at | DATETIME | 更新时间（自动更新） |

### 索引

| 索引名 | 列 | 用途 |
| --- | --- | --- |
| `uk_sc_qzsj_receipt_no` | `receipt_no` | 工单编号唯一 |
| `ix_sc_qzsj_creator_submitted` | `created_by, submitted_at, id` | 按提交人查询 + 排序 |
| `ix_sc_qzsj_type_submitted` | `type, submitted_at, id` | 类型筛选 + 排序 |
| `ix_sc_qzsj_status_submitted` | `status, submitted_at, id` | 状态筛选 + 排序 |
| `ix_sc_qzsj_collected_at` | `collected_at` | 取证时间过滤 |
| `ix_sc_qzsj_submitted_at` | `submitted_at` | 提交时间范围过滤 |
| `ix_sc_qzsj_deleted_at` | `deleted_at` | 保留索引 — 物理删除后无实际筛选价值 |
| `ix_sc_qzsj_branch_name` | `branch_name` | 按所属部门筛选 |

### API 端点

#### Dash-FastAPI-Admin（管理端）

| 方法 | 路径 | 权限标识 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_qzsj/list` | 按 `type` 分三类：`system:sc_qzsj_{propaganda|handling|violation}:list` | 分页查询（keyword/status/type/created_by/begin_time/end_time）；未传 `type` 时任一类型有权限即可 |
| GET | `/api/sc/system/sc_qzsj/{row_id}` | 按记录 `type` 校验 `...:query` | 详情（含附件元信息） |
| POST | `/api/sc/system/sc_qzsj` | 按请求体 `type` 校验 `...:add` | 管理员代建记录 |
| PUT | `/api/sc/system/sc_qzsj/{row_id}` | 按记录 `type` 校验 `...:edit` | 局部更新（按 `type` 过滤无关字段） |
| POST | `/api/sc/system/sc_qzsj/{row_id}/review` | 按记录 `type` 校验 `...:edit` | 标记已审查 / 退回未审查 |
| DELETE | `/api/sc/system/sc_qzsj/{ids}` | 逐条按记录 `type` 校验 `...:remove` | **物理删除**（逗号分隔，**同时回收绑定附件**） |
| POST | `/api/sc/system/sc_qzsj/export` | 按请求体 `type` 校验 `...:list` | 导出 Excel |

> 三类取证各自独立授权，权限键：宣传 `system:sc_qzsj_propaganda:*`、办理 `system:sc_qzsj_handling:*`、违规 `system:sc_qzsj_violation:*`。

#### Functions_web（小程序端 / 附件）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/sc_qzsj/` | 小程序提交（需 `X-Idempotency-Key`） |
| GET | `/sc_qzsj/` | 本人列表 |
| GET | `/sc_qzsj/{record_id}` | 本人详情 |
| PUT | `/sc_qzsj/{record_id}` | 本人更新 |
| DELETE | `/sc_qzsj/{record_id}` | 本人**物理删除**（**同时回收绑定附件**） |
| POST | `/sc_collection/files/upload` | 上传附件（`category=evidence`，需 `evidence_type`） |

### 业务说明

- **字段归一**：与当前 `type` 无关的字段一律写 `NULL`，避免切换类型前录入的隐藏字段混入业务数据。分组定义见后端 `QZSJ_PROPAGANDA_FIELDS` / `QZSJ_EVIDENCE_FIELDS`。
- 取证附件规则：**必填 1–5 个**。宣传取证仅图片（每张 ≤10 MiB）；办理/违规允许图片或视频（视频每个 ≤500 MiB）；**禁止普通文档**。
- `related_clause` 仅办理取证有效，违规取证强制置空。
- **删除语义**：同 `sc_ljsj`，为**物理删除**（`DELETE` 行，不可恢复），工单编号不复用；`deleted_at` 列保留但不再写入。
- **所属部门（`branch_name`）**：与 `sc_ljsj` 同一口径，创建时按提交人手机号反查 4 级部门树全路径；小程序提交与管理端代建均自动填充，客户端不可指定，反查失败留空。历史记录由 `data/db_migration/2026-11-07_add_sc_qzsj_branch_name.sql` 回填。
- 附件关联与 `attachment_paths` 语义同 `sc_ljsj`。

---

## 表名: `sc_collection_file`

> **所属数据库**: `biz_CoreData`（业务库）
>
> **建表来源**: `data/db_migration/2026-10-28_create_sc_ljsj_sc_qzsj.sql`
>
> **写入方**: 仅 Functions_web（Dash 管理端只读 + 删除时标记）

蓝军收集与取证收集共用的附件索引表。**真实文件落在 `SC_COLLECTION_UPLOAD_DIR`（默认 `/opt/yunshuoa/xcx_data/sc`）**，数据库只存相对路径。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INT | 主键ID，自增 |
| file_id | VARCHAR(36) | 对外不透明文件ID（UUID hex），UNIQUE |
| name | VARCHAR(255) | 展示文件名 |
| size | BIGINT | 文件字节数 |
| file_type | VARCHAR(16) | 分类 `image`/`video`/`document` |
| mime_type | VARCHAR(120) | MIME 类型 |
| category | VARCHAR(16) | 业务分类 `intel`（蓝军）/ `evidence`（取证） |
| storage_key | VARCHAR(500) | **相对存储路径**（如 `ljsj/img/<uuid>.jpg`），绝不对外返回 |
| uploaded_by | INT | 上传人用户ID |
| status | VARCHAR(16) | 状态 `unbound`/`bound`/`deleted`，默认 `unbound` |
| created_at | DATETIME | 上传时间 |
| expires_at | DATETIME | 未绑定附件过期时间（绑定后置 `NULL`） |
| deleted_at | DATETIME | 附件回收时间（记录删除或过期清理时写入） |

### 索引

| 索引名 | 列 | 用途 |
| --- | --- | --- |
| `uk_sc_collection_file_file_id` | `file_id` | 不透明 ID 唯一 |
| `ix_sc_collection_file_uploader` | `uploaded_by, created_at` | 按上传人查询 |
| `ix_sc_collection_file_expire` | `category, expires_at` | 过期未绑定清理扫描 |
| `ix_sc_collection_file_deleted_at` | `deleted_at` | 已回收附件过滤 |

### API 端点

| 方法 | 路径 | 归属 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sc/system/sc_collection/file/{file_id}` | Dash | 同源读取附件内容（图片/视频 inline，文档 attachment，支持 Range 206） |
| POST | `/sc_collection/files/upload` | Functions_web | 上传附件（multipart，不参与 JSON 加密） |
| GET | `/sc_collection/files/{file_id}` | Functions_web | 获取元信息并重签短期预览链接 |
| GET | `/sc_collection/files/{file_id}/content` | Functions_web | 短期签名 / Bearer 读取内容 |
| DELETE | `/sc_collection/files/{file_id}` | Functions_web | 删除本人**未绑定**附件 |

### 业务说明

- 磁盘布局：`xcx_data/sc/ljsj/{img,file}/`、`xcx_data/sc/qzsj/{img,video}/`；文件名规则 `{UUID hex}{扩展名}`。
- `storage_key` 只存相对路径，读取时用 `UPLOAD_ROOT + storage_key` 还原绝对路径；换服务器只需迁移目录。
- **回收的两种路径**（均「先改库、后删文件」）：
  1. **随记录删除**：记录被**物理删除**时，其全部绑定附件在同一事务内 `status='deleted'` + 写 `deleted_at` + 删除绑定行，事务提交后删除磁盘文件。Dash 管理端与 Functions_web 本人删除行为一致。
  2. **过期未绑定清理**：Functions_web 后台任务 `cleanup_expired_unbound_files` 扫描 `status='unbound'` 且 `expires_at` 已过的记录（默认 24 小时），清理时同样排除仍存在绑定行的附件。
- 物理删除失败只记录日志，不回滚已成功的业务删除；`deleted` 附件不再可读，也不再参与任何查询。
- Dash 管理端**没有**附件上传能力，`sc_collection_file` 的写入、`expires_at` 维护与签名链接全部由 Functions_web 负责。

---

## 表名: `sc_collection_file_bind`

> **所属数据库**: `biz_CoreData`（业务库）
>
> **建表来源**: `data/db_migration/2026-10-28_create_sc_ljsj_sc_qzsj.sql`

记录-附件绑定表。`file_id` 唯一约束保证**同一附件只能绑定一条记录**，从结构上禁止跨记录复用。

### 字段结构

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INT | 主键ID，自增 |
| file_id | VARCHAR(36) | 附件ID，UNIQUE |
| module | VARCHAR(16) | 业务模块 `ljsj`/`qzsj` |
| record_id | INT | 业务记录ID |
| created_at | DATETIME | 绑定时间 |

### 索引

| 索引名 | 列 | 用途 |
| --- | --- | --- |
| `uk_sc_collection_bind_file` | `file_id` | 单附件单记录（唯一） |
| `ix_sc_collection_bind_record` | `module, record_id` | 按记录聚合附件数量/列表 |

### 业务说明

- 新增/编辑记录时，`attachment_file_ids` 会**先解绑再按传入顺序绑定**（整体替换语义）。解绑只把附件状态回退为 `unbound`，**不会重算 `expires_at`**；因未绑定附件的过期清理任务要求 `expires_at IS NOT NULL`，被解绑的附件**不会被后台自动回收**（仍是可被再次绑定的未绑定附件）。
- 绑定成功时 `expires_at` 被置为 `NULL`，标记该附件已不再参与过期清理。
- 记录软删除时，绑定行在同一事务内被删除，附件状态置 `deleted`。
- 附件数量统计与详情附件列表都通过本表 JOIN `sc_collection_file` 得到，不依赖业务表的 `attachment_paths` 快照。

---

## 表名: `sc_collection_idempotency` / `sc_collection_receipt_seq`

> **所属数据库**: `biz_CoreData`（业务库）
>
> **使用者**: Functions_web 小程序端提交链路；Dash 管理端不写入

附件与工单编号的支撑表，SC 前端只读取记录中的 `receipt_no`，不直接操作这两张表。

### `sc_collection_idempotency`（创建接口幂等登记）

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| id | INT | 主键ID，自增 |
| user_id | INT | 提交人用户ID |
| module | VARCHAR(16) | 业务模块 `ljsj`/`qzsj` |
| idem_key | VARCHAR(64) | `X-Idempotency-Key` |
| request_hash | VARCHAR(64) | 请求正文 SHA-256 |
| record_id | INT | 首次创建的记录ID |
| receipt_no | VARCHAR(32) | 首次创建的工单编号 |
| status_code | INT | 首次响应状态码 |
| created_at | DATETIME | 创建时间 |

- 唯一约束 `uk_sc_collection_idem (user_id, module, idem_key)`。
- 同 key 同正文 → 幂等重放（返回首次结果）；同 key 不同正文 → `409 IDEMPOTENCY_PAYLOAD_MISMATCH`。

### `sc_collection_receipt_seq`（工单编号原子计数器）

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| prefix | VARCHAR(8) | 工单编号前缀 `INT`/`EVD`，联合主键 |
| biz_date | VARCHAR(8) | 业务日期 `YYYYMMDD`，联合主键 |
| current_value | INT | 当前序号，默认 `0` |
| updated_at | DATETIME | 更新时间（自动更新） |

- 通过 `SELECT ... FOR UPDATE` 行锁 + 主键唯一约束保证多进程唯一；首次插入冲突时重试走 UPDATE 分支。
- 工单编号规则：蓝军 `sc_lgsj_YYYYMMDDHHmmssNN`、取证 `sc_qzsj_YYYYMMDDHHmmssNN`（北京时间 24 小时制到秒 + 00–99 两位随机数，撞号换尾号重试）。`sc_collection_receipt_seq` 仅保留给历史数据，新记录不再使用。
