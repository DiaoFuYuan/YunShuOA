# 市场（SC）管理端接口文档

> 本文档以 `dash-fastapi-frontend-sc` 当前代码为基线，记录 Dash 管理端实际声明和调用的接口，并保留已确认的后端补充接口。
>
> **扫描基线**：2026-08-17；主要来源为 `app/Api/**`、`app/MapManagement/dispatch/CurrentUser.ts`、`app/DataReports/shared.tsx` 和 `vite.config.ts`。
>
> **2026-11-07 补充**：新增 §9 蓝军收集（`sc_ljsj`）、§10 取证收集（`sc_qzsj`）、§11 收集附件（`sc_collection`）；原 §9 「当前前端接口覆盖与维护规则」顺延为 §12。来源为 `app/Api/LjsjApi/index.ts`、`app/Api/QzsjApi/index.ts`、`app/CollectionManagement/*.tsx` 与 Dash 后端 `module_admin/controller/sc_controller/sc_{ljsj,qzsj,collection}_controller.py`。
>
> **2026-11-19 补充**：数据报表与收集管理改为「按三级选项卡细粒度授权」。数据报表新增 `wifi_scope` 参数，按 `wifi_data_id` 切分场景化/非场景化并分别鉴权（§1.1、§2.1）；取证收集按记录 `type` 分别校验宣传/办理/违规权限（§10.1～§10.7）；新增 §13 说明三级选项卡权限模型与显示开关。
>
> **前端部署**：生产页面位于 `https://www.example.com/dash/sc-center/`，业务请求使用 `/dash-api`；本地开发使用 `/dev-api`，由 Vite 代理至 `VITE_REMOTE_API`，未配置时回退 `http://127.0.0.1:9099`。

---

## 统一约定

- **业务路径**：SC 业务接口使用 `/api/sc/system/*`；登录、用户、部门和授权接口使用 `/api/sys/*`。
- **环境前缀**：浏览器实际请求地址为 `{base}{path}`。`base` 在本地为 `/dev-api`，生产为 `/dash-api`；本文表格只写后端 `path`。
- **会话鉴权**：前端统一使用 `credentials: "include"` 携带 Session Cookie，不在业务请求中自行拼接 `Authorization: Bearer`。
- **中心标识**：JSON 请求默认携带 `X-Dash-Center: sc-center`。
- **CSRF**：POST、PUT、PATCH、DELETE 请求会读取 `XSRF-TOKEN` Cookie，并自动补充 `X-CSRF-Token` 请求头。
- **登录密码**：先调用 `/api/sys/publicKey`，再使用 RSA-OAEP（SHA-256）生成 `password_cipher`；登录请求的 `password` 字段保持空字符串。
- **业务请求体**：当前前端直接发送普通 JSON，不再把请求体包装成 `{ encrypted: true, data: "..." }`。`encryptedFetch` 只是为兼容旧调用名保留的 Cookie、CSRF 和 401 包装器。
- **响应兼容**：当前接口以普通 JSON 为主；共享请求层的高层解析方法仍可兼容 `{ encrypted: true, data: "<base64>" }` 的 AES-256-GCM 响应。少数直接调用 `response.json()` 的接口要求后端返回普通 JSON。
- **权限**：具体 SC 接口仍按后端权限码或角色校验；系统用户与授权接口的权限由 Dash 后端统一控制。

### 通用响应结构

```json
{
  "code": 200,
  "msg": "success",
  "success": true,
  "time": "2026-07-12T01:28:53",
  "data": { ... }
}
```

分页接口兼容两种结构：顶层 `rows` / `total`，或 `data.rows` / `data.total`。前端不依赖响应中的 `page_num`、`page_size`、`has_next`，而是用请求页码和 `total` 计算分页状态。

---

## 1. 触客蓄水信息登记（sc_ckxs）

提供触客蓄水信息登记（`sc_ckxs` 表）的增删改查，支持分页查询、关键词搜索、精确过滤、批量删除。更新工单状态时自动同步关联的 WiFi 数据任务状态。

> 当前 `CkxsApi` 实际调用列表、新增、更新和单条删除；§1.2 详情与批量 ID 删除属于后端补充能力，当前页面未单独发起详情请求。

### 1.1 获取登记记录列表

- **URL**: `/api/sc/system/sc_ckxs/list`
- **Method**: `GET`
- **权限**: 场景化 `system:sc_ckxs:list` / 非场景化 `system:sc_non_scenario_ckxs:list`
  - 传入 `wifi_scope` 时校验对应的那一条权限；不传时按当前账号实际权限自动收窄范围（两者都有则不过滤）。
  - 场景化与非场景化的区分依据是记录 `wifi_data_id` 是否为空：非空=场景化，空=非场景化。
- **描述**: 分页查询触客蓄水登记列表，按 ID 倒序排列。支持关键词搜索和精确过滤。
- **参数**:
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`
  - `keyword`: 关键词（可选），模糊匹配工单号、关键人姓名、手机号
  - `submitter_phone`: 提交人手机号（可选），精确等值过滤
  - `work_order_status`: 工单状态（可选），精确等值过滤
  - `wifi_scope`: 数据报表范围（可选），`scenario` | `nonScenario`；传 `scenario` 时后端追加 `wifi_data_id IS NOT NULL`，传 `nonScenario` 时追加 `wifi_data_id IS NULL`
- **响应**: 分页结构，`data` 内包含 `rows`、`total`、`page_num`、`page_size`、`has_next`。每条记录字段见 [§1.6 数据模型](#16-数据模型)。
- **性能**: 数据库分页（非 Python 内存分页），`sc_ckxs` 表已加 `INDEX (work_order_status, id)`、`INDEX (submitter_phone, id)`、`INDEX (wifi_data_id)`。

### 1.2 获取登记记录详情

- **URL**: `/api/sc/system/sc_ckxs/{row_id}`
- **Method**: `GET`
- **权限**: 按记录归属校验 `system:sc_ckxs:query`（记录 `wifi_data_id` 非空）或 `system:sc_non_scenario_ckxs:query`（空）
- **描述**: 根据 ID 获取单条触客蓄水登记记录。
- **错误码**:
  - `data` 为空对象：记录不存在
- **响应**: 单条记录，字段见 [§1.6 数据模型](#16-数据模型)。

### 1.3 新增登记记录

- **URL**: `/api/sc/system/sc_ckxs`
- **Method**: `POST`
- **权限**: 按新记录归属校验 `system:sc_ckxs:add`（带 `wifi_data_id`）或 `system:sc_non_scenario_ckxs:add`（不带）
- **描述**: 创建一条新的触客蓄水登记记录。未传 `work_order_status` 时默认设为 `待处理`。若请求体中带有 `wifi_data_id`，会自动将关联的 `sc_wifi_data.task_status` 设为 `进行中`。
- **请求体**（JSON，所有字段可选）:
```json
{
  "work_order_no": "CKXS-20260713001",
  "contact_phone": "13800000001",
  "contact_name": "张三",
  "contact_address": "成都市高新区天府大道XXX号",
  "unit_door_number": "1栋2单元301室",
  "number_attribution": "电信",
  "package_tier": "100M",
  "actual_consumption": 99.00,
  "broadband_member_count": 3,
  "next_appointment_time": "2026-07-20T10:00:00",
  "appointment_package_remark": "客户希望升级到200M",
  "app_imgs_path": "/sc_ckxs/files/app_imgs/1719234000_abc123.jpg",
  "inquiry_comparison_path": "/sc_ckxs/files/wcsb_imgs/1719234001_def456.pdf",
  "supplementary_info": "客户为老用户，需要重点关注",
  "new_customer_intent": "有意向升级套餐",
  "work_order_status": "待处理",
  "wifi_data_id": 123456
}
```
- **错误码**:
  - `success:false, msg:"新增失败"`：数据库写入异常
- **响应**:
```json
{ "code": 200, "msg": "新增成功", "success": true }
```

### 1.4 更新登记记录

- **URL**: `/api/sc/system/sc_ckxs/{row_id}`
- **Method**: `PUT`
- **权限**: 按原记录归属校验 `system:sc_ckxs:edit` 或 `system:sc_non_scenario_ckxs:edit`
- **描述**: 更新指定登记记录。仅更新请求体中传入的字段（部分字段更新），未传入的字段保持不变。若修改了 `work_order_status`，会自动将变化同步到关联的 `sc_wifi_data.task_status`（同步规则见 [§1.7 状态同步规则](#17-状态同步规则)）。**审核人员自动维护**：状态改为 `已蓄水`（通过）或 `已拒绝`（拒绝）时，后端自动把 `reviewer_name` 写为当前登录管理员姓名；状态改回 `待处理`/`进行中`/`已完结` 时清空；状态未变化则不覆盖。
- **请求体**（JSON，所有字段可选，仅传需要更新的字段）:
```json
{
  "work_order_status": "已通过",
  "supplementary_info": "已审核通过"
}
```
- **错误码**:
  - `success:false, msg:"修改失败，数据不存在"`：目标记录不存在
  - `success:false, msg:"修改失败，无更新数据"`：请求体为空
- **响应**:
```json
{ "code": 200, "msg": "修改成功", "success": true }
```

### 1.5 删除登记记录

- **URL**: `/api/sc/system/sc_ckxs/{ids}`
- **Method**: `DELETE`
- **权限**: 逐条按记录归属校验 `system:sc_ckxs:remove` 或 `system:sc_non_scenario_ckxs:remove`
- **描述**: 批量删除触客蓄水登记记录。多个 ID 以逗号分隔。
- **参数**:
  - `ids`: 需要删除的主键 ID 列表，多个以逗号分隔（如 `1,2,3`）
- **错误码**:
  - `success:false, msg:"删除失败，ID为空"`：未传入有效 ID
- **响应**:
```json
{ "code": 200, "msg": "删除成功", "success": true }
```

### 1.6 数据模型

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键（自增，只读） |
| `work_order_no` | string? | 工单号（唯一） |
| `contact_phone` | string? | 关键人手机号 |
| `contact_name` | string? | 关键人姓名 |
| `contact_address` | string? | 关键人住址 |
| `unit_door_number` | string? | 具体单元门牌号 |
| `number_attribution` | string? | 号码归属 |
| `package_tier` | string? | 套餐档次 |
| `actual_consumption` | decimal? | 实际消费 |
| `broadband_member_count` | int? | 宽带成员数 |
| `next_appointment_time` | datetime? | 预约下次办理时间 |
| `appointment_package_remark` | string? | 备注预约套餐 |
| `app_imgs_path` | string? | APP图片路径 |
| `inquiry_comparison_path` | string? | 问查算比单路径 |
| `supplementary_info` | string? | 补充信息 |
| `new_customer_intent` | string? | 新增客户意向 |
| `work_order_status` | string? | 工单状态：`待处理`/`待管理员审批`/`已拒绝`/`已蓄水` |
| `reviewer_name` | string? | 审核人员：审核通过/拒绝时的操作人（管理台 = 当前登录管理员姓名，小程序自动审核 = `系统审核`）；状态未审核或已回退时为 `null` |
| `submitter_name` | string? | 提交人姓名 |
| `submitter_phone` | string? | 提交人手机号 |
| `wifi_data_id` | int? | 关联 `sc_wifi_data.id`（可选），用于将登记工单关联到 WiFi 采样数据 |
| `wifi_operator` | string? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 运营商 |
| `longitude` | float? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 设备经度 |
| `latitude` | float? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 设备纬度 |
| `grid_id` | string? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，所属自然村 CH 端质差分析 |
| `micro_grid_id` | string? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 设备覆盖分析 |
| `create_time` | datetime? | 创建时间（自动填充） |
| `update_time` | datetime? | 更新时间（自动更新） |

> **WiFi 冗余字段说明**：当传入 `wifi_data_id` 时，后端通过 `_populate_wifi_fields()` 自动从 `sc_wifi_data` 表查询并回填以上 5 个字段。使用 `setdefault` 语义——仅当字段未显式传入时才自动填充，允许前端手动覆盖。

### 1.7 状态同步规则

更新 `work_order_status` 时，若记录关联了 `wifi_data_id`，后端自动同步 `sc_wifi_data.task_status`：

| CKXS `work_order_status` | → WiFi `task_status` |
| :--- | :--- |
| `已蓄水` | `已蓄水` |
| `待处理` / `待管理员审批` / `已拒绝` / 其他 | `任务进行中` |

> **注意**：状态同步通过 `_sync_wifi_task_status()` 在事务内执行，同步后不自动 commit，由调用方管理事务边界。新增记录时若带有 `wifi_data_id`，也会触发首次同步。

#### 联动：task_status → task_progress_detail

当 `sc_wifi_data.task_status` 变为 **`已蓄水`** 或 **`已完结`** 时（无论通过 CKXS 同步、管理后台直接编辑、QJGL/XCBJ 联动等任意入口），后端通过 ORM `before_update` 事件自动将该点位的状态**追加**到对应任务的 `task_progress_detail` 中：

| 触发条件 | 写入内容 |
| :--- | :--- |
| `task_status` 变为 `已蓄水` | 追加 `"第N次": "已蓄水"` |
| `task_status` 变为 `已完结` | 追加 `"第N次": "已完结"` |

- N 根据该点位已有记录数自动递增（如已有"第一次""第二次"，则写入"第三次"）
- 纯追加、不覆盖，多次触发产生多条记录
- 通过 `sc_wifi_tasklist.point_coords` 中的点位 ID 反向查找所属任务（MySQL `JSON_CONTAINS`）
- 状态未变化或变为其他值（待处理/任务进行中）时**不触发**写入

		#### 文件路径与访问

		`app_imgs_path` 和 `inquiry_comparison_path` 存储的是**相对路径**（如 `/sc_ckxs/files/app_imgs/xxx.jpg`、`/sc_ckxs/files/wcsb_imgs/xxx.pdf`），由小程序端上传时写入。管理后台前端通过 `DataReports/shared.tsx` 中的 `buildPreviewUrl()` 将其转换为浏览器可访问的 URL：

		| DB 存储 | 前端 URL（生产环境） | 实际处理 |
		|---|---|---|
		| `/sc_ckxs/files/app_imgs/a.jpg` | `/dash-api/api/sc/system/sc_ckxs/files/app_imgs/a.jpg` | Dash 鉴权端点 → FileResponse |
		| `/sc_ckxs/files/wcsb_imgs/b.pdf` | `/dash-api/api/sc/system/sc_ckxs/files/wcsb_imgs/b.pdf` | 同上 |
		| 其他相对路径 | `/api{dbPath}` | 保留原始 `/api` 路径，由部署层按实际配置代理 |

		管理后台通过 `sc_ckxs_controller.py` 的鉴权下载端点（`Depends(LoginService.get_current_user)` + `CheckUserInterfaceAuth`）提供文件访问，已做路径穿越防护。`<img>` / `<video>` 标签通过 Session Cookie 自动鉴权，无需额外处理。

		> **安全加固（2026-08-05）**：已移除 `sub_applications/staticfiles.py` 中公开的 `/xcx_data/sc/ckxs` StaticFiles 挂载。文件访问统一走 Dash 后端的鉴权端点 `GET /api/sc/system/sc_ckxs/files/{app_imgs,wcsb_imgs}/{filename}`。

	---

## 2. 弃降管理（sc_qjgl）

提供弃降管理登记（`sc_qjgl` 表）的增删改查，支持分页查询、关键词搜索、精确过滤、批量删除。

> 当前 `QjglApi` 实际调用列表、新增、更新和单条删除；§2.2 详情与批量 ID 删除属于后端补充能力，当前页面未单独发起详情请求。

### 2.1 获取登记记录列表

- **URL**: `/api/sc/system/sc_qjgl/list`
- **Method**: `GET`
- **权限**: 场景化 `system:sc_qjgl:list` / 非场景化 `system:sc_non_scenario_qjgl:list`
  - 规则与 [§1.1](#11-获取登记记录列表) 一致：传 `wifi_scope` 校验对应权限，不传则按实际权限收窄。
- **描述**: 分页查询弃降管理登记列表，按 ID 倒序排列。支持关键词搜索和精确过滤。
- **参数**:
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`
  - `keyword`: 关键词（可选），模糊匹配工单号、客户姓名、本网号码
  - `submitter_phone`: 提交人联系方式（可选），精确等值过滤
  - `work_order_status`: 工单状态（可选），精确等值过滤
  - `wifi_scope`: `scenario` | `nonScenario`（可选）
- **响应**: 分页结构，`data` 内包含 `rows`、`total`、`page_num`、`page_size`、`has_next`。每条记录字段见 [§2.6 数据模型](#26-数据模型)。
- **性能**: 数据库分页（非 Python 内存分页），`sc_qjgl` 表已加 `INDEX (work_order_status, id)`、`INDEX (submitter_phone, id)`、`INDEX (wifi_data_id)`。

### 2.2 获取登记记录详情

- **URL**: `/api/sc/system/sc_qjgl/{row_id}`
- **Method**: `GET`
- **权限**: 按记录归属校验 `system:sc_qjgl:query`（记录 `wifi_data_id` 非空）或 `system:sc_non_scenario_qjgl:query`（空）
- **描述**: 根据 ID 获取单条弃降管理登记记录。
- **错误码**:
  - `data` 为空对象：记录不存在
- **响应**: 单条记录，字段见 [§2.6 数据模型](#26-数据模型)。

### 2.3 新增登记记录

- **URL**: `/api/sc/system/sc_qjgl`
- **Method**: `POST`
- **权限**: 按新记录归属校验 `system:sc_qjgl:add`（带 `wifi_data_id`）或 `system:sc_non_scenario_qjgl:add`（不带）
- **描述**: 创建一条新的弃降管理登记记录。未传 `work_order_status` 时默认设为 `待处理`。
- **请求体**（JSON，所有字段可选）:
```json
{
  "work_order_no": "QJGL-20260713001",
  "local_number": "13800000001",
  "submitter_name": "张三",
  "submitter_phone": "13800000000",
  "remote_number": "18900000001",
  "remote_attribution": "电信",
  "handling_entity": "某营业厅",
  "customer_name": "李四",
  "id_number": "110101199001011234",
  "address": "成都市高新区",
  "gender": "男",
  "ethnicity": "汉",
  "work_order_status": "待处理",
  "image_paths": "[\"/sc_qjgl/files/imgs/1719234001_def456.jpg\"]",
  "supplementary_info": "客户希望尽快办理弃降",
  "new_customer_intent": "有意向办理宽带",
  "wifi_data_id": 123456
}
```
- **错误码**:
  - `success:false, msg:"新增失败"`：数据库写入异常
- **响应**:
```json
{ "code": 200, "msg": "新增成功", "success": true }
```

### 2.4 更新登记记录

- **URL**: `/api/sc/system/sc_qjgl/{row_id}`
- **Method**: `PUT`
- **权限**: 按原记录归属校验 `system:sc_qjgl:edit` 或 `system:sc_non_scenario_qjgl:edit`
- **描述**: 更新指定登记记录。仅更新请求体中传入的字段（部分字段更新），未传入的字段保持不变。**审核人员自动维护**：状态改为 `已弃降`（通过）或 `已拒绝`（拒绝）时，后端自动把 `reviewer_name` 写为当前登录管理员姓名；状态改回 `待处理`/`进行中`/`已完结` 时清空；状态未变化则不覆盖。
- **请求体**（JSON，所有字段可选，仅传需要更新的字段）:
```json
{
  "work_order_status": "已通过",
  "supplementary_info": "已审核通过"
}
```
- **错误码**:
  - `success:false, msg:"修改失败，数据不存在"`：目标记录不存在
  - `success:false, msg:"修改失败，无更新数据"`：请求体为空
- **响应**:
```json
{ "code": 200, "msg": "修改成功", "success": true }
```

### 2.5 删除登记记录

- **URL**: `/api/sc/system/sc_qjgl/{ids}`
- **Method**: `DELETE`
- **权限**: 逐条按记录归属校验 `system:sc_qjgl:remove` 或 `system:sc_non_scenario_qjgl:remove`
- **描述**: 批量删除弃降管理登记记录。多个 ID 以逗号分隔。
- **参数**:
  - `ids`: 需要删除的主键 ID 列表，多个以逗号分隔（如 `1,2,3`）
- **错误码**:
  - `success:false, msg:"删除失败，ID为空"`：未传入有效 ID
- **响应**:
```json
{ "code": 200, "msg": "删除成功", "success": true }
```

### 2.6 数据模型

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键（自增，只读） |
| `work_order_no` | string? | 工单号（唯一） |
| `local_number` | string? | 本网号码 |
| `submitter_name` | string? | 提交人姓名 |
| `submitter_phone` | string? | 提交人联系方式 |
| `remote_number` | string? | 异网号码 |
| `remote_attribution` | string? | 异网归属（运营商/区域） |
| `handling_entity` | string? | 办理主体 |
| `customer_name` | string? | 客户姓名 |
| `id_number` | string? | 身份证号 |
| `address` | string? | 住址 |
| `gender` | string? | 性别 |
| `ethnicity` | string? | 民族 |
| `work_order_status` | string? | 工单状态：`待处理`/`待管理员审批`/`已拒绝`/`已蓄水` |
| `reviewer_name` | string? | 审核人员：审核通过/拒绝时的操作人（管理台 = 当前登录管理员姓名，小程序自动审核 = `系统审核`）；状态未审核或已回退时为 `null` |
| `image_paths` | string? | 现场照片路径（JSON 数组字符串，由小程序端上传） |
| `supplementary_info` | string? | 补充信息 |
| `new_customer_intent` | string? | 新增客户意向 |
| `wifi_data_id` | int? | 关联 `sc_wifi_data.id`（可选），用于将弃降登记工单关联到 WiFi 采样数据 |
| `wifi_operator` | string? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 运营商 |
| `longitude` | float? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 设备经度 |
| `latitude` | float? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 设备纬度 |
| `grid_id` | string? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，所属自然村 CH 端质差分析 |
| `micro_grid_id` | string? | **WiFi 冗余字段** — 根据 `wifi_data_id` 自动回填，WiFi 设备覆盖分析 |
| `create_time` | datetime? | 创建时间（自动填充） |
| `update_time` | datetime? | 更新时间（自动更新） |

> **说明**：新增时自动设置 `work_order_status="待处理"`（若未传入）。管理端可对任意记录执行增删改查，无提交人限制。
>
	> **WiFi 冗余字段说明**：当传入 `wifi_data_id` 时，后端通过 `_populate_wifi_fields()` 自动从 `sc_wifi_data` 表查询并回填以上 5 个字段。使用 `setdefault` 语义——仅当字段未显式传入时才自动填充，允许前端手动覆盖。

		#### 文件路径与访问

		当前管理端 QJGL 请求模型只读写 `image_paths`，不提交 `video_path`。图片路径可存储为相对路径（如 `/sc_qjgl/files/imgs/1719234001_def456.jpg`），管理后台前端通过 `DataReports/shared.tsx` 中的 `buildPreviewUrl()` 将其转换为浏览器可访问的 URL：

		| DB 存储 | 前端 URL（生产环境） | 实际处理 |
		|---|---|---|
		| `/sc_qjgl/files/imgs/a.jpg` | `/dash-api/api/sc/system/sc_qjgl/files/imgs/a.jpg` | Dash 鉴权端点 → FileResponse |
		| 其他相对路径 | `/api{dbPath}` | 保留原始 `/api` 路径，由部署层按实际配置代理 |

		管理后台通过 `sc_qjgl_controller.py` 的鉴权下载端点提供文件访问。`<img>` 标签依赖 Session Cookie 鉴权，无需额外拼接 Token。

		> **当前前端路径**：QJGL 图片统一访问 `GET /api/sc/system/sc_qjgl/files/imgs/{filename}`；当前管理端不声明视频上传或视频读取接口。

	---

## 3. 客户信息管理（sc_xcbj）

提供客户信息登记（`sc_xcbj` 表）的增删改查，支持分页查询、关键词搜索、批量删除。

### 3.1 获取登记记录列表

- **URL**: `/api/sc/system/sc_xcbj/list`
- **Method**: `GET`
- **权限**: `system:sc_xcbj:list`
- **描述**: 分页查询客户信息登记列表，按 ID 倒序排列。支持关键词搜索。**列表接口使用 LEFT JOIN `sc_wifi_data` 一次性返回关联 WiFi 信息**，前端无需逐条查询 WiFi 表。
- **参数**:
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`
  - `keyword`: 关键词（可选），模糊匹配客户姓名、电话号码、点位地址
- **响应**: 分页结构，`data` 内包含 `rows`、`total`、`page_num`、`page_size`、`has_next`。每条记录字段见 [§3.6 数据模型](#36-数据模型)。

### 3.2 获取登记记录详情

- **URL**: `/api/sc/system/sc_xcbj/{row_id}`
- **Method**: `GET`
- **权限**: `system:sc_xcbj:query`
- **描述**: 根据 ID 获取单条客户信息登记记录。
- **错误码**:
  - `data` 为空对象：记录不存在
- **响应**: 单条记录，字段见 [§3.6 数据模型](#36-数据模型)。

### 3.3 新增登记记录

- **URL**: `/api/sc/system/sc_xcbj`
- **Method**: `POST`
- **权限**: `system:sc_xcbj:add`
- **描述**: 创建一条新的客户信息登记记录。
- **请求体**（JSON，所有字段可选）:
	```json
	{
	  "customer_name": "张三",
	  "phone_number": "13800138000",
	  "wifi_data_id": 123456,
	  "site_address": "XX路XX号"
	}
	```
	- **错误码**:
	  - `success:false, msg:"新增失败"`：数据库写入异常
- **响应**:
```json
{ "code": 200, "msg": "新增成功", "success": true }
```

### 3.4 更新登记记录

- **URL**: `/api/sc/system/sc_xcbj/{row_id}`
- **Method**: `PUT`
- **权限**: `system:sc_xcbj:edit`
- **描述**: 更新指定登记记录。仅更新请求体中传入的字段（部分字段更新），未传入的字段保持不变。
- **请求体**（JSON，所有字段可选，仅传需要更新的字段）:
	```json
	{
	  "customer_name": "李四",
	  "phone_number": "13900139000",
	  "wifi_data_id": 123456,
	  "site_address": "YY路YY号"
	}
	```
- **错误码**:
  - `success:false, msg:"修改失败，数据不存在"`：目标记录不存在
  - `success:false, msg:"修改失败，无更新数据"`：请求体为空
- **响应**:
```json
{ "code": 200, "msg": "修改成功", "success": true }
```

### 3.5 删除登记记录

- **URL**: `/api/sc/system/sc_xcbj/{ids}`
- **Method**: `DELETE`
- **权限**: `system:sc_xcbj:remove`
- **描述**: 批量删除客户信息登记记录。多个 ID 以逗号分隔。
- **参数**:
  - `ids`: 需要删除的主键 ID 列表，多个以逗号分隔（如 `1,2,3`）
- **错误码**:
  - `success:false, msg:"删除失败，ID为空"`：未传入有效 ID
- **响应**:
```json
{ "code": 200, "msg": "删除成功", "success": true }
```

### 3.6 数据模型

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键（自增，只读） |
| `customer_name` | string | 客户姓名（**必填**，NOT NULL） |
| `phone_number` | string | 电话号码（**必填**，NOT NULL） |
| `wifi_data_id` | int? | 关联 `sc_wifi_data.id`（可选），用于将客户信息关联到 WiFi 采样数据 |
| `site_address` | string? | 点位地址 |
| `wifi_district` | string? | **列表接口 LEFT JOIN 返回** — WiFi 区县 |
| `wifi_service_center` | string? | **列表接口 LEFT JOIN 返回** — WiFi 服务中心 |
| `wifi_operator` | string? | **列表接口 LEFT JOIN 返回** — WiFi 运营商 |
| `wifi_village_id` | string? | **列表接口 LEFT JOIN 返回** — WiFi 自然村ID |
| `create_time` | datetime? | 创建时间（自动填充） |
| `update_time` | datetime? | 更新时间（自动更新） |

> **说明**：管理端可对任意记录执行增删改查，无提交人限制。

### 3.7 与 WiFi 数据的联动

当前 Dash 前端在新增或编辑 XCBJ 时只提交 `customer_name`、`phone_number`、`wifi_data_id`、`site_address`，不会额外调用 WiFi 状态更新接口。若业务要求办结后同步点位状态，该行为必须由 Dash 后端事务负责，不能依赖前端补写。

管理端仍可通过 `PUT /api/sc/system/sc_wifi_data/{row_id}` 单独修改 `task_status`；后续任务进度联动以部署中的 Dash 后端实现为准。

---

## 4. WiFi 任务列表管理（sc_wifi_tasklist）

| 方法 | 路径 | 权限 | 说明 |
| :--- | :--- | :--- | :--- |
| GET | `/api/sc/system/sc_wifi_tasklist/list` | `system:sc_wifi_tasklist:list` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | 分页查询 |
| GET | `/api/sc/system/sc_wifi_tasklist/{row_id}` | `system:sc_wifi_tasklist:query` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | 获取单条任务详情 |
| GET | `/api/sc/system/sc_wifi_tasklist/{task_id}/wifi-data` | `system:sc_wifi_tasklist:query` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | 获取任务下所有点位 WiFi 数据 |
| GET | `/api/sc/system/sc_wifi_tasklist/{task_id}/progress` | `system:sc_wifi_tasklist:query` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | 🆕 获取任务触客记录 |
| POST | `/api/sc/system/sc_wifi_tasklist` | `system:sc_wifi_tasklist:add` | 新增任务 |
| PUT | `/api/sc/system/sc_wifi_tasklist/{row_id}` | `system:sc_wifi_tasklist:edit` | 更新任务 |
| PUT | `/api/sc/system/sc_wifi_tasklist/{task_id}/progress` | `system:sc_wifi_tasklist:edit` | 🆕 更新任务触客记录 |
| DELETE | `/api/sc/system/sc_wifi_tasklist/{ids}` | `system:sc_wifi_tasklist:remove` | 批量删除（逗号分隔） |

> **权限说明**: 读接口（`list` / `query` / `wifi-data`）使用 `CheckPermOrRoleAuth`，满足**任一条件**即可访问：① 拥有对应的权限标识符；② 角色为 `market_admin` / `customer_admin` / `cloud_network_admin`。写接口（`add` / `edit` / `remove`）仍使用严格权限校验 `CheckUserInterfaceAuth`，仅角色不行。

> **删除归属校验**: 仅超级管理员（`admin`）/ 系统管理员（`system_admin`）可删除全部任务；其余用户只能删除自己创建的任务（按 `created_by_name` / `created_by_phone` 与当前登录用户匹配，任一匹配即可）。历史任务缺少创建人字段时无法确认归属，非管理员不可删除。

**列表查询参数**：`page_num`、`page_size`、`task_name`（模糊）、`status`、`service_center`、`assigned_user_account`

**性能**：数据库分页，WiFi 点位数据通过 `WHERE id IN (...)` 批量获取（非逐条查询）。`sc_wifi_tasklist` 表已加 `INDEX (status, id)`、`INDEX (assigned_user_phone, id)`。

**任务响应字段**：

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键（自增） |
| `task_name` | string? | 任务名称 |
| `point_count` | int? | 点位数量 |
| `polygon_coords` | string? | 多边形坐标（JSON字符串） |
| `point_coords` | string? | 点位坐标列表（JSON字符串，格式 `[{"id":113990,"lat":30.515,"lng":105.565}]`） |
| `assigned_user_name` | string? | 指派人姓名 |
| `assigned_user_phone` | string? | 指派人电话 |
| `assigned_user_account` | string? | 指派人账号 |
| `service_center` | string? | 服务中心 |
| `status` | string? | 任务状态；前端兼容 `待处理`、`进行中`/`任务进行中`、`已完成`/`已完结`、`已蓄水`、`危险状态` 等别名 |
| `task_progress_detail` | string? | 🆕 任务进度详情（JSON格式，记录触客次数） |
| `finished_at` | datetime? | 完成时间 |
| `created_at` | datetime? | 创建时间 |
| `updated_at` | datetime? | 更新时间 |

### 新增请求体示例

```json
{
  "taskName": "船山区WiFi采集任务-0708",
  "pointCount": 50,
  "polygonCoords": "[[105.56,30.51],[105.57,30.51],[105.57,30.52]]",
  "pointCoords": "[{\"id\":113990,\"lat\":30.515,\"lng\":105.565}]",
  "assignedUserName": "张三",
  "assignedUserPhone": "13800000000",
  "assignedUserAccount": "zhangsan",
  "serviceCenter": "船山城区服务中心"
}
```

> **注意**：接口同时兼容 `snake_case`（`task_name`）和 `camelCase`（`taskName`）。

### 获取任务下 WiFi 数据

`GET /api/sc/system/sc_wifi_tasklist/{task_id}/wifi-data`

**逻辑**：解析 `point_coords` → 提取点位 ID → `WHERE sc_wifi_data.id IN (...)` 批量查询 → 返回 WiFi 数据列表（字段详见 §5.2）。

**异常返回**：

| 情况 | 响应 |
| :--- | :--- |
| 任务不存在 | `success:false, msg:"任务不存在"` |
| `point_coords` 为空 | 空数组 `[]` |
| JSON 格式异常 | `success:false, msg:"任务点位坐标数据格式异常"` |

> 当前管理端只依赖上述 Dash 路径。任务点位列表也可能由前端根据 `point_coords` 中的 ID，回退调用 `GET /api/sc/system/sc_wifi_data/{row_id}` 逐条补齐。

### 🆕 获取任务触客记录

`GET /api/sc/system/sc_wifi_tasklist/{task_id}/progress`

**描述**：获取指定任务的触客记录详情，记录每个点位的多次触客情况。

**触客时间（2026-09-03）**：传入 `?include_time=true` 后，每条记录由状态字符串变为
`{ "visit_status": "不在家（客户长期出差）", "visit_time": "2026-09-01T10:12:30+08:00" }`。
`visit_time` 由服务端生成并持久化，旧记录为 `null`，前端显示 `—`，不得用当前时间或任务创建时间补齐。
同一任务、点位、触客次数重复提交时保留首次时间，写入请求体仍只有 `point_id`、`visit_count`、`visit_status`。
不传参数仍返回下方示例的字符串结构；任务列表和详情中的 `task_progress_detail` 也仍只有状态字符串。
管理端任务详情抽屉、地图报表点位明细均单独请求带时间记录，按北京时间展示到秒，统计仍只按状态汇总。
GET 使用现有登录态与 Dash 代理，请求和响应为明文 JSON，无需额外加密。

**权限**：`system:sc_wifi_tasklist:query` 或角色 `market_admin` / `customer_admin` / `cloud_network_admin`

**响应示例**：
```json
{
  "code": 200,
  "msg": "success",
  "success": true,
  "data": {
    "123": {
      "第一次": "不在家",
      "第二次": "已完成",
      "第三次": "已蓄水",
      "第四次": "已完结"
    },
    "456": {
      "第一次": "已完成",
      "第二次": "已蓄水"
    }
  }
}
```

**数据格式说明**：
- 键（Key）：点位ID（对应 `point_coords` 中的 `id`）
- 值（Value）：触客记录对象
  - 键：触客次数（如"第一次"、"第二次"……由前端手动追加；"第N次"也可能由后端自动同步，key 格式一致）
  - 值：触客状态（如"不在家"、"已完成"、"已蓄水"、"已完结"）

> **自动同步说明**：标记为 `已蓄水` 或 `已完结` 的条目可能是由后端 ORM 事件自动追加的（详见 [§1.7 联动规则](#联动task_status--task_progress_detail)）。前端无需区分手动/自动来源，统一展示即可。

**异常返回**：
| 情况 | 响应 |
| :--- | :--- |
| 任务不存在 | `success:false, msg:"任务不存在"` |
| 无触客记录 | `data: {}` |

---

### 🆕 更新任务触客记录

`PUT /api/sc/system/sc_wifi_tasklist/{task_id}/progress`

**描述**：更新指定任务中某个点位的触客记录。支持多次触客，每次触客会自动追加到记录中。

**权限**：`system:sc_wifi_tasklist:edit`

**请求体**（JSON）：
```json
{
  "point_id": "123",
  "visit_count": "第一次",
  "visit_status": "不在家"
}
```

**字段说明**：
| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `point_id` | string | 是 | 点位ID（对应 `point_coords` 中的 `id`） |
| `visit_count` | string | 是 | 触客次数（如"第一次"、"第二次"、"第三次"） |
| `visit_status` | string | 是 | 触客状态（如"不在家"、"已完成"、"已蓄水"） |

**响应示例**：
```json
{
  "code": 200,
  "msg": "触客记录更新成功：点位123 - 第一次 - 不在家",
  "success": true
}
```

**数据存储格式**：
```json
{
  "123": {
    "第一次": "不在家",
    "第二次": "不在家",
    "第三次": "已完成"
  }
}
```

**异常返回**：
| 情况 | 响应 |
| :--- | :--- |
| 任务不存在 | `success:false, msg:"任务不存在"` |
| 缺少必要参数 | `success:false, msg:"缺少必要参数：point_id, visit_count, visit_status"` |

---

## 5. WiFi 数据管理（sc_wifi_data）

### 5.1 CRUD 接口

| 方法 | 路径 | 权限 | 说明 |
| :--- | :--- | :--- | :--- |
| GET | `/api/sc/system/sc_wifi_data/list` | `system:sc_wifi_data:list` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | 分页查询（Redis 缓存，TTL 5 分钟）；非超管按归属区县过滤（见 §5.9） |
| GET | `/api/sc/system/sc_wifi_data/sync-meta` | `system:sc_wifi_data:list` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | **🆕 缓存校验元数据**（不走 Redis，实时库查）；区县口径与 `/list` 一致 |
| GET | `/api/sc/system/sc_wifi_data/{row_id}` | `system:sc_wifi_data:query` \| `market_admin` \| `customer_admin` \| `cloud_network_admin` | 获取单条详情；非超管仅限本人归属区县，跨区县返回"无权查看" |
| POST | `/api/sc/system/sc_wifi_data` | `system:sc_wifi_data:add` | 新增数据 |
| POST | `/api/sc/system/sc_wifi_data/bulk` | `system:sc_wifi_data:add` | 批量导入，当前地图导入功能实际调用 |
| PUT | `/api/sc/system/sc_wifi_data/{row_id}` | `system:sc_wifi_data:edit` | 更新数据 |
| DELETE | `/api/sc/system/sc_wifi_data/{ids}` | `system:sc_wifi_data:remove` | 批量删除（逗号分隔） |
| POST | `/api/sc/system/sc_wifi_data/cache/clear` | 管理员 | 后端补充接口：清理 Redis 缓存；当前前端未调用 |

> **权限说明**: 读接口（`list` / `sync-meta` / `query`）使用 `CheckPermOrRoleAuth`，满足**任一条件**即可访问：① 拥有对应的权限标识符；② 角色为 `market_admin` / `customer_admin` / `cloud_network_admin`。写接口（`add` / `edit` / `remove`）仍使用严格权限校验。
>
> **数据权限说明**: 非超管（`admin` / `system_admin`）访问读接口时，后端通过 `GetBusinessScope()` 依据登录用户部门树自动收敛到**本人归属区县**，前端传入的 `city` / `district` 参数与该条件为 **AND** 关系，无法借参数扩大数据范围。归一化与过滤规则详见 [§5.9 区县数据权限](#59-区县数据权限)。

**列表查询参数**：`page_num`、`page_size`、`city`、`district`、`service_center`、`wifi_mac`、`wifi_operator`、`task_status`、`date`、`min_lng`、`min_lat`、`max_lng`、`max_lat`、`force_refresh`（可选，boolean，默认 `false`）。地图全量缓存当前按每页 `5000` 条、并发 `2` 页读取，并在失败时最多尝试 `3` 次。

### 5.2 响应字段（45 列活跃 + 8 列废弃）

| 字段 | 类型 | DO列类型 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | int | `BigInteger` | 主键（自增） |
| `date` | string | `Date` | 日期（`YYYY-MM-DD`，字段校验器自动转换 `datetime.date`） |
| `city` | string | `String(100)` | 城市（NOT NULL） |
| `district` | string | `String(100)` | 区域（NOT NULL） |
| `service_center` | string | `String(100)` | 服务中心（NOT NULL） |
| `market_grid` | string? | `String(100)` | 市场网格（可空） |
| `wifi_mac` | string | `String(200)` | WiFi Mac（NOT NULL，索引） |
| `wifi_operator` | string | `String(100)` | WIFI运营商（NOT NULL） |
| `longitude` | float? | `Double` | wifi设备经度 |
| `latitude` | float? | `Double` | wifi设备纬度 |
| `building_id` | string? | `String(50)` | 归属楼宇ID |
| `property_id` | string? | `String(50)` | 归属物业点ID |
| `village_id` | string? | `String(50)` | 归属自然村ID |
| `grid_id` | string? | `String(50)` | 所属自然村CH端质差分析 |
| `micro_grid_id` | string? | `String(50)` | WIFI设备覆盖分析 |
| `connected_devices` | int? | `BigInteger` | 连接手机数 |
| `strongest_signal` | float? | `Double` | 最强WIFI信号强度 |
| `total_samples` | int? | `BigInteger` | WIFI总采样点 |
| `poor_samples` | int? | `BigInteger` | WIFI质差采样点(-70) |
| `poor_sample_ratio` | float? | `Double` | WIFI质差采样点占比(-70) |
| `my_broadband_other_number` | int? | `BigInteger` | 我宽异号数 |
| `other_broadband_my_number` | int? | `BigInteger` | 异宽我号数 |
| `my_broadband_my_number` | int? | `BigInteger` | 我宽我号数 |
| `other_broadband_other_number` | int? | `BigInteger` | 异宽异号数 |
| `samples_8_13` | int? | `BigInteger` | WIFI采样点数(8~13点) |
| `samples_13_18` | int? | `BigInteger` | WIFI采样点数(13~18点) |
| `samples_18_23` | int? | `BigInteger` | WIFI采样点数(18~23点) |
| `samples_other` | int? | `BigInteger` | WIFI采样点数(其他时段) |
| `sample_ratio_8_13` | float? | `Double` | WIFI采样点占比(8~13点) |
| `sample_ratio_13_18` | float? | `Double` | WIFI采样点占比(13~18点) |
| `sample_ratio_18_23` | float? | `Double` | WIFI采样点占比(18~23点) |
| `sample_ratio_other` | float? | `Double` | WIFI采样点占比(其他时段) |
| `concentration_period` | string? | `String(20)` | WIFI用户集中时段 |
| `concentration_days_8_13` | int? | `BigInteger` | WIFI用户集中天数(8~13点) |
| `concentration_days_13_18` | int? | `BigInteger` | WIFI用户集中天数(13~18点) |
| `concentration_days_18_23` | int? | `BigInteger` | WIFI用户集中天数(18~23点) |
| `concentration_days_other` | int? | `BigInteger` | WIFI用户集中天数(其他时段) |
| `task_status` | string | `String(20)` | 任务状态（NOT NULL，默认`待处理`）；显示层兼容 `进行中`/`任务进行中` 与 `已完成`/`已完结` 等别名 |
| `finished_at` | datetime? | `DateTime` | 完成时间 |
| `created_at` | datetime | `DateTime` | 创建时间（`CURRENT_TIMESTAMP`） |
| `updated_at` | datetime | `DateTime` | 更新时间（`ON UPDATE CURRENT_TIMESTAMP`） |

> **废弃字段（8 列）**：时段划分已从 `8~12/12~18/18~24/0~8` 迁移至 `8~13/13~18/18~23/其他`。旧字段 `samples_8_12`、`samples_12_18`、`samples_18_24`、`samples_0_8`、`sample_ratio_8_12`、`sample_ratio_12_18`、`sample_ratio_18_24`、`sample_ratio_0_8` 数据库中保留但 API 不再返回。

### 5.3 新增请求体示例

```json
{
  "date": "2026-07-08",
  "city": "遂宁",
  "district": "船山区",
  "service_center": "船山城区服务中心",
  "market_grid": "网格A",
  "wifi_mac": "AA:BB:CC:DD:EE:FF",
  "wifi_operator": "中国移动",
  "longitude": 105.565,
  "latitude": 30.515,
  "connected_devices": 12,
  "strongest_signal": -45.5,
  "total_samples": 100,
  "poor_samples": 5,
  "poor_sample_ratio": 0.05
}
```

> **说明**：新增时默认 `task_status="待处理"`。索引列：`date`、`city`、`wifi_mac`。

### 5.4 Redis 缓存与强制刷新

分页查询 `GET /api/sc/system/sc_wifi_data/list` 启用 Redis 缓存，TTL 5 分钟。数据变更（新增/更新/删除）时自动 `SCAN` 清除所有 `sc_wifi:list:v1:*` 前缀缓存。

**`force_refresh` 参数**（🆕）：

| `force_refresh` | 行为 |
| :--- | :--- |
| `false`（默认） | 优先读 Redis → 未命中则查 DB → 写入 Redis（现有逻辑不变） |
| `true` | **跳过 Redis** → 直接查 DB → 用数据库结果**更新** Redis → 返回真实数据 |

当 `force_refresh=true` 且数据库返回 0 条时，后端会**删除**对应条件下的旧 Redis 缓存（而非写入空结果）。

**示例**：
```
GET /api/sc/system/sc_wifi_data/list?page_num=1&page_size=200&force_refresh=true
```

> **说明**：`force_refresh` 不纳入业务查询条件，仅控制缓存层行为。前端在 `sync-meta` 检测到数据变更后使用此参数获取最新数据。

**缓存清理**：所有写操作（新增/修改/删除/批量删除/批量导入/任务状态更新）在**数据库事务成功提交后**自动清理相关 Redis 缓存，避免回滚导致缓存不一致。直接执行 SQL 修改数据库时不会触发缓存清理，此时可通过以下方式之一确保一致性：
1. 推荐：统一通过后端管理接口修改数据
2. 调用 `POST /api/sc/system/sc_wifi_data/cache/clear` 手动清理
3. 等待前端通过 `sync-meta` 发现摘要变化 + `force_refresh=true` 绕过旧缓存

### 5.5 `date` 字段特殊处理

> `sc_wifi_data.date` 数据库列为 `DATE` 类型，SQLAlchemy 返回 `datetime.date` 对象。Pydantic VO 模型通过 `@field_validator("date", mode="before")` 自动转为 `"YYYY-MM-DD"` 字符串。前端无需感知。

### 5.6 缓存校验元数据（🆕 sync-meta）

- **URL**: `/api/sc/system/sc_wifi_data/sync-meta`
- **Method**: `GET`
- **权限**: `system:sc_wifi_data:list`（复用列表权限）
- **描述**: 返回当前数据集的轻量摘要（总数、最大主键、最大更新时间），供前端判断 IndexedDB 缓存是否仍然有效。**不读取 Redis 缓存，每次实时查库**。
- **HTTP 缓存**: 响应头 `Cache-Control: no-store, no-cache, must-revalidate`（禁止一切缓存）
- **查询参数**:

| 参数 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `city` | string | 否 | 城市过滤（与 `/list` 保持一致） |
| `district` | string | 否 | 区县过滤（与 `/list` 保持一致） |

- **SQL 查询**（未指定区域且为管理员时）:
  ```sql
  SELECT COUNT(*) AS total, COALESCE(MAX(id),0) AS max_id, MAX(updated_at) AS max_updated_at
  FROM sc_wifi_data;
  ```
- **业务权限过滤**：非管理员用户按所属分公司自动收敛为本人归属区县（通过 `GetBusinessScope()` 解析 `branch_name` → `core_district`）。区县条件**始终生效**，即使请求携带 `city` / `district` 参数也只做 **AND** 收窄，不能借参数扩大范围；归一化规则与 `/list` 完全一致（见 §5.9）。

- **成功响应（有数据）**:
  ```json
  {
    "code": 200,
    "success": true,
    "message": "查询成功",
    "data": {
      "total": 300000,
      "max_id": 356821,
      "max_updated_at": "2026-07-18T20:30:00+08:00"
    }
  }
  ```

- **成功响应（数据库为空）**:
  ```json
  {
    "code": 200,
    "success": true,
    "message": "查询成功",
    "data": {
      "total": 0,
      "max_id": 0,
      "max_updated_at": null
    }
  }
  ```

- **示例**:
  ```
  GET /api/sc/system/sc_wifi_data/sync-meta
  GET /api/sc/system/sc_wifi_data/sync-meta?city=遂宁&district=船山区
  ```

> **前端使用**: 将 IndexedDB 缓存的 `total`、`maxDatabaseId`、`maxUpdatedAt` 与此接口返回的 `total`、`max_id`、`max_updated_at` 三字段比较。全部一致则缓存有效；任一不同则调用 `/list?force_refresh=true` 全量拉取。

> ⚠️ **路由顺序陷阱**：如果路由注册顺序为 `/{row_id}` 在前、`/sync-meta` 在后，FastAPI 会把 `sync-meta` 当作 `row_id` 参数去匹配 `/{row_id}`，导致 422 校验错误（`sync-meta` 无法转为 `int`）。**必须确保** `@router.get("/sync-meta")` 注册在 `@router.get("/{row_id}")` 之前：
> ```python
> @router.get("/sync-meta")      # ✅ 先注册
> async def sync_meta(): ...
> 
> @router.get("/{row_id}")       # ✅ 后注册
> async def detail(row_id: int): ...
> ```

### 5.7 缓存清理接口（🆕 cache/clear）

- **URL**: `/api/sc/system/sc_wifi_data/cache/clear`
- **Method**: `POST`
- **权限**: 管理员（`system:sc_wifi_data:edit` 或独立管理员权限）
- **描述**: 清理 WiFi 数据查询相关的所有 Redis 缓存。**不修改数据库**，仅清除缓存。
- **用途**: 管理员直接通过 SQL 修改数据库后，调用此接口确保前端下次请求获取最新数据。
- **响应**:
  ```json
  { "code": 200, "msg": "缓存已清理", "success": true }
  ```

### 5.8 批量导入接口（bulk）

- **URL**: `/api/sc/system/sc_wifi_data/bulk`
- **Method**: `POST`
- **描述**: 地图批量导入功能把解析后的行作为 `rows` 数组一次提交。
- **请求体**:

  ```json
  {
    "rows": [
      {
        "date": "2026-08-17",
        "city": "遂宁",
        "district": "船山区",
        "wifi_mac": "AA:BB:CC:DD:EE:FF",
        "longitude": 105.565,
        "latitude": 30.515
      }
    ]
  }
  ```

- **响应兼容**: 前端接受 `data` 内或响应顶层的 `total`、`success`、`failed`、`errors`。`errors` 项格式为 `{ "row_index": 0, "message": "错误原因" }`；若后端只返回通用成功消息，前端按整批成功处理。

### 5.9 区县数据权限（🆕 区县归一化过滤）

非超管（`admin` / `system_admin` 之外的角色，含 `market_admin`）访问 `/list`、`/sync-meta`、`/{row_id}` 时，后端依据登录用户的部门树自动收敛到本人归属区县，不信任前端传入的任何扩大范围参数。

**区县判定流程**：

1. `GetBusinessScope()` 按部门树"二级归属"取出分公司节点（如 `遂宁分公司 / 蓬溪分公司 / 市场部` → `蓬溪分公司`）。
2. 通过 `normalize_district_name()` 归一化为**核心区县名**：`蓬溪分公司` / `蓬溪县` / `蓬溪` → `蓬溪`（依次去掉 `分公司` 及 `区/县/市` 后缀，并与五个已知区县比对）。
3. 数据库过滤条件为 **包含匹配**：`WHERE district LIKE '%蓬溪%'`，因此历史数据中的 `蓬溪`、`蓬溪县`、`蓬溪分公司` 均可命中。

| 用户部门 | 归一化结果 | 过滤条件 |
| :--- | :--- | :--- |
| `遂宁分公司 / 蓬溪分公司 / 市场部` | `蓬溪` | `district LIKE '%蓬溪%'` |
| `遂宁分公司 / 船山分公司 / 集客部` | `船山` | `district LIKE '%船山%'` |
| `遂宁分公司 / 市公司 / …`（无归属区县） | 无法识别 | 不按区县限制（与"全市管理权限"配置一致） |

**各接口口径**：

- `/list`：区县条件与 `city` / `district` 等查询参数为 **AND** 关系。例如蓬溪管理员请求 `district=射洪县` 时结果为 0 条，无法借参数查看其他区县。
- `/sync-meta`：使用与 `/list` **完全相同**的归一化规则，且区县条件始终生效（即使请求携带 `district` 参数）。
- `/{row_id}`：详情按记录的 `district` 字段校验，非本人归属区县的记录返回"无权查看其他区县的WiFi数据"；记录不存在返回"记录不存在"。

> **历史问题修复**：此前 DAO 对 `district` 使用**精确匹配**（`district == 核心区县`），而库中 `district` 存的是带后缀的值（`蓬溪县`、`船山区`、`射洪县` 等），导致非超管永远查询到 0 条点位。现改为归一化 + 包含匹配后，`list` 与 `sync-meta` 对区县管理员均返回本人区县的真实总量。

---

## 6. 部门用户查询（dept_user）

根据部门层级路径查询该部门及其子部门下的所有用户，供前端派发任务时选择指派对象。

- **URL**: `/api/sc/system/dept_user/listByDeptPath`
- **Method**: `GET`
- **鉴权**: 前端通过共享请求层携带 Session Cookie；是否开放匿名访问或要求登录，以当前部署的 Dash 后端为准
- **参数**:
  - `dept_path`: 部门路径，用 `/` 分隔各级部门名称（必填），如 `遂宁分公司/蓬溪分公司/集客部`
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `100`

- **响应**: 分页结构，返回匹配部门路径及其子部门的用户。当前前端兼容 `sys_user` 风格字段并统一转换为派发用户模型，不假设具体数据库表。

---

## 7. 当前前端依赖的系统接口

本节来自当前 `app/Api` 和页面调用链。它们不使用 `/api/sc/system/` 前缀，但同样由 SC 管理端通过 `/dev-api` 或 `/dash-api` 请求。

### 7.1 登录、会话与 MFA

| 方法 | 路径 | 当前前端用途 |
| :--- | :--- | :--- |
| GET | `/api/sys/captchaImage` | 获取顺序点击验证码挑战；禁用浏览器缓存，失败时重试一次 |
| POST | `/api/sys/captcha/verify` | 提交 `challenge_id`、随机 `client_nonce` 和点击 `points`，换取一次性 `captcha_ticket` |
| GET | `/api/sys/publicKey` | 获取 `public_key`、`kid`，算法必须兼容 `RSA-OAEP-256` |
| POST | `/api/sys/login` | `multipart/form-data` 登录；提交 `username`、空 `password`、`password_cipher`、`kid`、`captcha_ticket` |
| POST | `/api/sys/mfa/totp/verify` | 提交 `mfa_transaction_id` 和 `code` |
| POST | `/api/sys/mfa/recovery/verify` | 提交 `mfa_transaction_id` 和 `recovery_code` |
| POST | `/api/sys/logout` | 注销当前 Session，并清理前端本地登录状态 |
| GET | `/api/sys/getInfo` | 获取当前用户、角色与权限 |
| GET | `/api/sys/getRouters` | 获取当前用户菜单路由 |

登录接口成功可直接返回 `code: 200` 和 Token；需要二次验证时返回 HTTP/业务码 `202`、`mfa_required`、`mfa_transaction_id`、`available_methods`、`expires_in`。前端当前支持 `totp`、`recovery`、`webauthn` 的能力识别，但只实现了 TOTP 和恢复码提交函数。

### 7.2 系统用户与部门

| 方法 | 路径 | 参数或请求体 | 当前用途 |
| :--- | :--- | :--- | :--- |
| GET | `/api/sys/system/user/deptTree` | — | 部门层级、市场部部门节点 |
| GET | `/api/sys/system/dept/list` | `dept_name?`、`status?` | 全量部门树 |
| POST | `/api/sys/system/dept` | `parent_id`、`dept_name`、`order_num`，以及可选负责人、电话、邮箱、状态 | 新增部门 |
| DELETE | `/api/sys/system/dept/{ids}` | 逗号分隔部门 ID | 删除部门 |
| GET | `/api/sys/system/user/list` | `page_num`、`page_size`、`dept?`、`dept_id?` | 用户管理列表；当前每页 250 条、最多 6 页并发读取 |
| GET | `/api/sys/system/user/{user_id}` | 路径参数 | 获取单个用户 |
| POST | `/api/sys/system/user` | 用户资料；新建时密码先用 RSA-OAEP 加密 | 新增用户 |
| PUT | `/api/sys/system/user` | `user_id` 加用户资料 | 更新用户 |
| DELETE | `/api/sys/system/user/{ids}` | 逗号分隔用户 ID | 单个或批量删除用户 |
| PUT | `/api/sys/system/user/changeStatus` | `user_id`、`status` | 启用或停用用户 |
| PUT | `/api/sys/system/user/resetPwd` | `user_id`、`password_cipher`、`kid` | 重置用户密码 |
| GET | `/api/sys/system/user/checkPhone` | `phonenumber` | 校验手机号是否已存在 |
| GET | `/api/sys/system/user/authRole/{user_id}` | 路径参数 | 获取用户可选角色及选中状态 |
| POST | `/api/sys/system/user/export` | `dept: "市场部"`、`work_type` | 下载用户 Excel |
| POST | `/api/sys/system/user/importData` | `update_support=false`；`multipart/form-data` 的 `file` | 导入用户 |
| GET | `/api/sys/system/user/profile` | — | 地图派发场景读取当前用户和部门路径 |

用户新增/更新的当前字段映射为：`dept_id`、`user_name`、`nick_name`、`real_name`、`phonenumber`、`email`、`sex`、`post_type`、`status`、`work_type`、`role_ids?`。其中 `work_type`：`0` 为自有人员，`1` 为三方人员；`sex`：`0` 男、`1` 女、`2` 未知。

新增用户未填写密码时，前端补为 `123456` 后沿用 RSA 加密提交。Excel 导入支持可选的“登录密码”列；缺少该列或密码为空时，前端在上传文件中补为 `123456`，已有密码原样保留。导入后端优先读取该列并生成密码哈希；旧客户端未传密码时仍使用系统初始密码配置。编辑已有用户不自动修改密码。此导入行为需要同步部署支持“登录密码”列的后端。

### 7.3 身份、页面权限与数据范围

| 方法 | 路径 | 参数或请求体 | 当前用途 |
| :--- | :--- | :--- | :--- |
| GET | `/api/sys/system/authorization/identities` | — | 获取可配置身份列表 |
| GET | `/api/sys/system/authorization/schema` | — | 获取 Tab 与表单权限结构 |
| GET | `/api/sys/system/authorization/list` | `identity_key` | 获取指定身份的权限明细 |
| POST | `/api/sys/system/authorization/save` | `permission_id?`、`identity_key`、`permission_type`、`resource_key`、`resource_name`、`action`、`status` | 保存单条权限 |
| GET | `/api/sys/system/authorization/data-scope/{identity_key}` | 路径参数 | 获取身份数据范围 |
| PUT | `/api/sys/system/authorization/data-scope` | `identity_key`、`scope_type`、`dept_ids` | 保存身份数据范围 |
| GET | `/api/sys/system/authorization/user-by-phone` | `phone` | 按手机号搜索用户 |
| PUT | `/api/sys/system/authorization/user-identity` | `user_id`、`identity_key` | 分配用户身份 |
| PUT | `/api/sys/system/authorization/user-dept` | `user_id`、`dept_id` | 分配用户部门 |
| GET | `/api/sys/system/authorization/my-access` | — | 获取当前用户可访问 Tab、表单动作、身份和角色 |

权限状态使用字符串：`"0"` 表示启用，`"1"` 表示停用。`my-access` 当前期望的数据包括 `identity`、`tabs`、`forms`、`role_keys`。

三级选项卡的可见性由 `my-access.forms` 推导：某个 form 只要存在任一已启用的 action，对应选项卡就会出现在侧边栏；四类 action 全关则隐藏。详见 [§13](#13-数据报表与收集管理的三级选项卡权限)。各类权限键与接口的对应关系见 §1、§2、§10 各接口的「权限」字段。

**系统身份一览**（`IDENTITY_OPTIONS`）：

| identity_key | 显示名 | 权限范围 |
| :--- | :--- | :--- |
| `super_admin` | 超级管理员 | 全部（`*:*:*`，不受授权配置限制） |
| `system_admin` | 系统管理员 | 系统管理 + SC 业务页 |
| `customer_admin` | 集客管理员 | 集客业务 |
| `cloud_network_admin` | 云网管理员 | 云网业务 |
| `market_admin` | 市场管理员 | SC 业务页（含收集管理） |
| `market_specialty_admin` | 专业管理员 | SC 业务页，数据范围=所在服务中心实时计算 |
| `inverted_triangle_admin` | 倒三角管理员 | 仅「数据报表」下场景化弃降管理 + 非场景化弃降管理 |

`inverted_triangle_admin` 只授予 `system:sc_qjgl:*` 与 `system:sc_non_scenario_qjgl:*`；
不授予 `system:sc_ckxs:*`，因此看不到触客蓄水与现场办结，也没有收集管理入口。

### 7.4 应用授权

| 方法 | 路径 | 参数或请求体 | 当前用途 |
| :--- | :--- | :--- | :--- |
| GET | `/api/sys/system/auth-manage/apps` | — | 获取可授权应用列表 |
| GET | `/api/sys/system/auth-manage/list` | `page_num`、`page_size`、`real_name?`、`phonenumber?`、`dept_id?` | 获取用户应用授权状态 |
| PUT | `/api/sys/system/auth-manage/toggle` | `phonenumber`、`app_id`、`status` | 修改应用授权 |

应用授权同样使用 `"0"` 启用、`"1"` 停用。当前前端按市场部部门分别读取，每页最多 250 条，并在写入后回查确认；后端 `toggle` 若返回 `data.status`，前端以该持久化状态为准。

### 7.5 高德地图调用边界

地点提示、逆地址解析和行政区边界通过高德 JS API 插件直接调用，不属于 Dash REST 接口：

- `AutoComplete.search`：地点提示；
- `Geocoder.getAddress`：GCJ-02 坐标逆地址解析；
- `DistrictSearch.search`：行政区边界。

因此不要为这三项在 Dash 后端文档中虚构 `/api/*` 路径。

---

## 8. 市场部管理员用户管理（sys_admin_user_sc）

本节为已确认的 Dash 后端补充接口。当前前端只调用 §8.6 的“修改自身密码”；§8.1～§8.4 尚未在 `app/Api` 中声明，不应据此判断页面已接入对应管理能力。新增管理员仍使用后端 `CreateAdmin.py` 脚本。

### 8.1 获取管理员用户列表

- **URL**: `/api/sc/system/admin_user_sc/list`
- **Method**: `GET`
- **权限**: `system:admin_user_sc:list`
- **描述**: 分页查询管理员用户列表，按 user_id 倒序排列。支持关键词搜索。**列表接口不返回密码字段**。
- **参数**:
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`
  - `keyword`: 关键词（可选），模糊匹配用户账号、用户昵称、手机号码
- **响应**: 分页结构，`data` 内包含 `rows`、`total`、`page_num`、`page_size`、`has_next`。每条记录字段见 [§8.5 数据模型](#85-数据模型)。

### 8.2 获取管理员用户详情

- **URL**: `/api/sc/system/admin_user_sc/{user_id}`
- **Method**: `GET`
- **权限**: `system:admin_user_sc:query`
- **描述**: 根据 user_id 获取单个管理员用户的详细信息。
- **参数**:
  - `user_id`: 用户ID（路径参数）
- **错误码**:
  - 记录不存在或已删除: 返回空对象
- **响应**: 单个 `AdminUserScDetailModel` 对象，字段见 [§8.5 数据模型](#85-数据模型)。

### 8.3 更新管理员用户

- **URL**: `/api/sc/system/admin_user_sc/{user_id}`
- **Method**: `PUT`
- **权限**: `system:admin_user_sc:edit`
- **描述**: 更新管理员用户信息。支持部分字段更新，仅传需要更新的字段即可。若传入 `password` 字段，将重新进行 bcrypt 哈希。
- **请求体**（JSON，所有字段可选，仅传需要更新的字段）:
  ```json
  {
    "nick_name": "新昵称",
    "status": "1",
    "password": "NewP@ssw0rd"
  }
  ```
- **错误码**:
  - 记录不存在: `修改失败，数据不存在`
  - 用户账号冲突: `修改失败，用户账号 'xxx' 已存在`
- **响应**:
  ```json
  { "code": 200, "msg": "修改成功", "success": true }
  ```

### 8.4 删除管理员用户

- **URL**: `/api/sc/system/admin_user_sc/{ids}`
- **Method**: `DELETE`
- **权限**: `system:admin_user_sc:remove`
- **描述**: 批量软删除管理员用户（设置 `del_flag='2'`）。多个 ID 以逗号分隔。
- **参数**:
  - `ids`: 需要删除的用户 ID 列表，多个以逗号分隔（如 `1,2,3`）
- **注意**: 此操作为软删除，不会物理删除数据库记录。
- **响应**:
  ```json
  { "code": 200, "msg": "删除成功", "success": true }
  ```

### 8.5 数据模型

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `user_id` | int | 主键（自增，只读） |
| `dept_id` | int | 部门ID |
| `user_name` | str | 用户账号（登录名） |
| `nick_name` | str | 用户昵称 |
| `user_type` | str | 系统身份（`0`=系统用户） |
| `email` | str | 用户邮箱 |
| `phonenumber` | str | 手机号码 |
| `sex` | str | 用户性别（`0`=男 `1`=女 `2`=未知） |
| `avatar` | str | 头像地址 |
| `password` | str | 密码（bcrypt 哈希，列表接口不返回） |
| `status` | str | 帐号状态（`0`=正常 `1`=停用） |
| `del_flag` | str | 删除标志（`0`=存在 `2`=删除） |
| `login_ip` | str | 最后登录IP |
| `login_date` | datetime | 最后登录时间 |
| `create_by` | str | 创建者 |
| `create_time` | datetime | 创建时间（只读） |
| `update_by` | str | 更新者 |
| `update_time` | datetime | 更新时间（只读） |
| `remark` | str | 备注 |

### 8.6 修改自身密码

- **URL**: `/api/sc/system/admin_user_sc/profile/updatePwd`
- **Method**: `PUT`
- **权限**: **无需额外权限** — 仅校验登录态，任何已登录的市场部管理员可修改自己的密码
- **描述**: 当前登录管理员修改自身密码。后端从会话中自动获取 `user_id`，**无需**前端传入用户 ID，确保只能修改本人密码。此接口不同于 §8.3 的管理员管理接口（需 `system:admin_user_sc:edit` 权限），专门用于顶部菜单「修改密码」功能。
- **请求体**（JSON）:
  ```json
  {
    "password": "NewP@ssw0rd"
  }
  ```
  | 字段 | 类型 | 必填 | 说明 |
  | :--- | :--- | :--- | :--- |
  | `password` | string | ✅ | 新密码（明文，至少 6 位，服务端自动 bcrypt 哈希） |
- **错误码**:
  - `success:false, msg:"修改失败，用户数据不存在"`：当前会话关联的用户记录不存在
- **响应**:
  ```json
  { "code": 200, "msg": "密码修改成功", "success": true }
  ```
- **前端调用**: `UserApi/index.ts` → `updateCurrentAdminPassword()` 已指向此端点。修改成功后自动退出登录，用户需用新密码重新登录。

> **设计说明**: 参照 `user_controller.py` 的 `PUT /system/user/profile/updatePwd`（sys_user 的自我改密），为 sys_admin_user_sc 提供对等的自我改密能力。两条链路隔离：§8.3 的 `PUT /{user_id}` 用于管理员互改（需 `system:admin_user_sc:edit`），本接口用于本人改密（仅需登录）。

---

## 9. 蓝军收集（sc_ljsj）

管理端蓝军收集模块。小程序端提交的原始记录与附件由 Functions_web 落盘，Dash 管理端只做读取、代建、编辑、审查与软删除；附件通过 §11 的预览代理读取。

- **前端代码**：`app/Api/LjsjApi/index.ts`、`app/CollectionManagement/LjsjPanel.tsx`
- **当前调用**：列表、新增、更新、审查（标记/退回）、单条删除。详情接口已实现但当前列表数据足以渲染，未单独发起请求。
- **附件字段**：响应同时返回 `attachments`（实时聚合）与 `attachment_paths`（业务表冗余快照）；前端在 `attachments` 为空时回退解析 `attachment_paths`。

### 9.1 获取蓝军收集列表

- **URL**: `/api/sc/system/sc_ljsj/list`
- **Method**: `GET`
- **权限**: `system:sc_ljsj:list`
- **描述**: 分页查询蓝军收集记录，按 `submitted_at DESC, id DESC` 排序。默认过滤 `deleted_at IS NULL`。
- **参数**:
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`
  - `keyword`: 关键词（可选），模糊匹配信息名称 / 信息简述 / 工单编号 / 提交人姓名 / 提交人手机号
  - `status`: 状态（可选），`submitted` / `reviewed`
  - `info_type`: 信息类型（可选），精确匹配
  - `created_by`: 提交人用户 ID（可选）
  - `begin_time` / `end_time`: 提交时间范围（`YYYY-MM-DD`，含边界）
- **响应**: 分页结构，`data` 内包含 `rows`、`total`、`page_num`、`page_size`、`has_next`。每条记录字段见 [§9.8 数据模型](#98-数据模型)。
- **性能**: 数据库分页；`sc_ljsj` 已建 `(created_by, submitted_at, id)`、`(status, submitted_at, id)`、`(info_type)` 索引。附件数量由公共 DAO 单独聚合，避免 JOIN 影响分页口径。

### 9.2 获取蓝军收集详情

- **URL**: `/api/sc/system/sc_ljsj/{row_id}`
- **Method**: `GET`
- **权限**: `system:sc_ljsj:query`
- **描述**: 获取单条记录，含完整附件元信息。
- **错误码**:
  - `data` 为空对象：记录不存在或已软删除
- **响应**: 单条记录，字段见 [§9.8 数据模型](#98-数据模型)。

### 9.3 新增蓝军收集记录（管理员代建）

- **URL**: `/api/sc/system/sc_ljsj`
- **Method**: `POST`
- **权限**: `system:sc_ljsj:add`
- **描述**: 管理员代建记录。`receipt_no` 由服务端按 `sc_lgsj_YYYYMMDDHHmmssNN` 生成，`status` 固定初始化为 `submitted`。
- **请求体**（JSON）:
```json
{
  "info_type": "政策类",
  "info_name": "某区域业务政策调整",
  "info_brief": "政策内容、适用区域和有效期说明。",
  "created_by": 36,
  "created_by_name": "张三",
  "created_by_phone": "13800000000",
  "submitted_at": "2026-10-28 11:30:00",
  "attachment_file_ids": ["3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8"]
}
```
- **字段说明**:
  | 字段 | 必填 | 说明 |
  | :--- | :--- | :--- |
  | `info_type` | 是 | `作战类` / `通报类` / `政策类` / `基础信息类` / `网络类` |
  | `info_name` | 是 | ≤100 字符 |
  | `info_brief` | 是 | ≤1000 字符 |
  | `created_by` | 否 | 为空时取当前登录管理员 |
  | `created_by_name` / `created_by_phone` | 否 | 提交人快照，为空时按 `created_by` 反查填充 |
  | `submitted_at` | 否 | 为空时取当前时间 |
  | `attachment_file_ids` | 否 | 必须为**本人上传且未绑定**的 `intel` 附件 ID；≤10 个，其中图片 ≤9、文档 ≤5，禁止视频 |
- **响应**:
```json
{ "code": 200, "msg": "新增成功", "success": true }
```

### 9.4 更新蓝军收集记录

- **URL**: `/api/sc/system/sc_ljsj/{row_id}`
- **Method**: `PUT`
- **权限**: `system:sc_ljsj:edit`
- **描述**: 仅更新传入字段，未传字段保持原值。传入 `attachment_file_ids` 时**整体替换**绑定关系（先解绑再绑定）。
- **请求体**（JSON，所有字段可选）:
```json
{
  "info_type": "通报类",
  "info_name": "调整后的名称",
  "info_brief": "调整后的简述",
  "review_remark": "补充说明",
  "attachment_file_ids": ["3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8"]
}
```
- **错误码**:
  - `success:false, msg:"修改失败，数据不存在"`：目标记录不存在或已删除
  - `success:false, msg:"修改失败，无更新数据"`：请求体为空
- **响应**:
```json
{ "code": 200, "msg": "修改成功", "success": true }
```

### 9.5 审查蓝军收集记录

- **URL**: `/api/sc/system/sc_ljsj/{row_id}/review`
- **Method**: `POST`
- **权限**: `system:sc_ljsj:edit`
- **描述**: 标记已审查或退回未审查。审查人由服务端从当前登录态推断，**不接受客户端指定**。
- **请求体**:
```json
{ "review_remark": "材料齐全，通过", "reviewed": true }
```
- **字段说明**:
  | 字段 | 类型 | 必填 | 说明 |
  | :--- | :--- | :--- | :--- |
  | `review_remark` | string | 否 | 审查备注，≤1000 字符 |
  | `reviewed` | bool | 否 | 默认 `true`；传 `false` 时退回为 `submitted` 并清空审查人/审查时间 |
- **响应**:
```json
{ "code": 200, "msg": "审查成功", "success": true }
```

### 9.6 删除蓝军收集记录

- **URL**: `DELETE /api/sc/system/sc_ljsj/{ids}`
- **Method**: `DELETE`
- **权限**: `system:sc_ljsj:remove`
- **描述**: **物理删除**记录（`DELETE` 行，不可恢复），并**同时回收其绑定附件**：
  1. 附件 `sc_collection_file.status` 置 `deleted`、写 `deleted_at`；
  2. 删除 `sc_collection_file_bind` 绑定行；
  3. 以上两步与记录删除在**同一事务**内完成，事务提交后删除磁盘文件。

  物理文件删除失败只记录日志，不回滚已成功的业务删除。工单编号由 `sc_collection_receipt_seq` 独立计数，删除记录不影响编号连续性。
- **参数**:
  - `ids`: 需要删除的主键 ID 列表，多个以逗号分隔（如 `12,13`）。仅处理仍存在的记录，重复删除返回 `共 0 条`。
- **响应**:
```json
{ "code": 200, "msg": "删除成功，共 1 条", "success": true }
```
- **错误码**:
  - `success:false, msg:"删除失败，ID为空"`：未传入有效 ID
  - `success:false, msg:"删除失败，ID格式错误"`：ID 非整数

> 当前前端 `LjsjPanel` 只发起单条删除（`DELETE /{id}`），后端同时兼容多 ID 逗号分隔。

### 9.7 导出蓝军收集（后端补充，当前前端未调用）

- **URL**: `/api/sc/system/sc_ljsj/export`
- **Method**: `POST`
- **权限**: `system:sc_ljsj:list`
- **描述**: 导出为 Excel 文件流（二进制响应，非 JSON）。列顺序见后端 `export_sc_ljsj_list_services`。

### 9.8 数据模型

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键（只读） |
| `receipt_no` | string | 工单编号 `sc_lgsj_YYYYMMDDHHmmssNN`，唯一，服务端生成 |
| `info_type` | string | 信息类型（5 种枚举） |
| `info_name` | string | 信息名称（≤100） |
| `info_brief` | string | 信息简述（≤1000） |
| `status` | string | `submitted`（待审查）/ `reviewed`（已审查） |
| `created_by` | int | 提交人用户 ID |
| `created_by_name` | string | 提交人姓名快照 |
| `created_by_phone` | string | 提交人手机号快照 |
| `branch_name` | string? | **所属部门** — 提交人所属 4 级部门树全路径（如 `遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心`）；服务端按手机号自动填充，客户端不可指定 |
| `submitted_at` | datetime | 提交时间（`YYYY-MM-DD HH:mm:ss`，Asia/Shanghai） |
| `reviewed_by` | int? | 审查人用户 ID（未审查为 `null`） |
| `reviewed_by_name` | string? | 审查人姓名快照 |
| `reviewed_at` | datetime? | 审查时间 |
| `review_remark` | string? | 审查备注 |
| `attachment_count` | int | 当前绑定附件数量（实时聚合） |
| `attachments` | array | 附件元信息列表，元素结构见 [§11.2](#112-附件元信息结构) |
| `attachment_paths` | string? | 业务表冗余快照（JSON 字符串），`attachments` 为空时前端回退解析 |
| `deleted_at` | datetime? | 软删除时间（正常记录为 `null`） |
| `created_at` / `updated_at` | datetime | 创建 / 更新时间 |

---

## 10. 取证收集（sc_qzsj）

管理端取证收集模块，三类取证（宣传 / 办理 / 违规）共用一张表，按 `type` 区分。与 §9 的差异在于**字段归一**：与当前 `type` 无关的字段一律写 `NULL`。

- **前端代码**：`app/Api/QzsjApi/index.ts`、`app/CollectionManagement/QzsjPanel.tsx`
- **当前调用**：列表、新增、更新、审查（标记/退回）、单条删除。详情接口已实现但未单独发起请求。

### 10.1 获取取证收集列表

- **URL**: `/api/sc/system/sc_qzsj/list`
- **Method**: `GET`
- **权限**: 按 `type` 分三类独立校验
  - `propaganda` → `system:sc_qzsj_propaganda:list`
  - `handling` → `system:sc_qzsj_handling:list`
  - `violation` → `system:sc_qzsj_violation:list`
  - 未传 `type` 时，只要拥有任一类 `list` 权限即放行（保持列表页可汇总展示）。
- **描述**: 分页查询取证记录，按 `submitted_at DESC, id DESC` 排序。默认过滤 `deleted_at IS NULL`。
- **参数**:
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`
  - `keyword`: 关键词（可选），模糊匹配工单编号 / 取证地点 / 分类 / 申诉号码 / 举报问题 / 凭证要点 / 提交人姓名 / 提交人手机号
  - `status`: `submitted` / `reviewed`
  - `type`: `propaganda` / `handling` / `violation`
  - `created_by`: 提交人用户 ID（可选）
  - `begin_time` / `end_time`: 取证时间范围（`YYYY-MM-DD`，含边界）
- **响应**: 分页结构，字段见 [§10.8 数据模型](#108-数据模型)。
- **性能**: 数据库分页；索引 `(created_by, submitted_at, id)`、`(type, submitted_at, id)`、`(status, submitted_at, id)`、`(collected_at)`。

### 10.2 获取取证收集详情

- **URL**: `/api/sc/system/sc_qzsj/{row_id}`
- **Method**: `GET`
- **权限**: 按记录 `type` 校验 `system:sc_qzsj_{propaganda|handling|violation}:query`
- **描述**: 获取单条记录，含完整业务字段与附件元信息。
- **错误码**:
  - `data` 为空对象：记录不存在或已软删除
- **响应**: 单条记录，字段见 [§10.8 数据模型](#108-数据模型)。

### 10.3 新增取证收集记录（管理员代建）

- **URL**: `/api/sc/system/sc_qzsj`
- **Method**: `POST`
- **权限**: 按请求体 `type` 校验 `system:sc_qzsj_{propaganda|handling|violation}:add`
- **描述**: 管理员代建记录。`receipt_no` 按 `sc_qzsj_YYYYMMDDHHmmssNN` 生成，`status` 初始化为 `submitted`。
- **请求体（宣传取证）**:
```json
{
  "type": "propaganda",
  "collected_at": "2026-10-28 11:30",
  "category": "号卡",
  "location": "某网点现场宣传位置及简要说明",
  "feedback": "",
  "attachment_file_ids": ["3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8"]
}
```
- **请求体（办理取证）**:
```json
{
  "type": "handling",
  "collected_at": "2026-10-28 11:30",
  "reported_from": "LT",
  "report_type": "资费",
  "appeal_number": "13800000000",
  "report_problem": "举报问题说明",
  "evidence_point": "凭证中能直接定位问题的要点",
  "related_clause": "选中的条例原文1；选中的条例原文2",
  "attachment_file_ids": ["3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8"]
}
```
- **字段约束**:
  | 字段 | 必填 | 约束 |
  | :--- | :--- | :--- |
  | `type` | 是 | `propaganda` / `handling` / `violation` |
  | `collected_at` | 是 | `YYYY-MM-DD HH:mm[:ss]`，带时区时换算为 Asia/Shanghai |
  | `category` | 宣传必填 | ≤32 字符（预设可自定义） |
  | `location` | 宣传必填 | ≤100 字符 |
  | `feedback` | 否 | ≤1000 字符 |
  | `reported_from` | 办理/违规必填 | 仅 `DX` / `LT`（服务端转大写） |
  | `report_type` | 办理/违规必填 | ≤32 字符 |
  | `appeal_number` | 办理/违规必填 | ≤32 字符，按字符串保存 |
  | `report_problem` | 办理/违规必填 | ≤500 字符 |
  | `evidence_point` | 办理/违规必填 | ≤500 字符 |
  | `related_clause` | 办理选填 | ≤4000 字符，中文分号连接；违规取证置空 |
  | `attachment_file_ids` | 是 | **1–5 个**本人上传且未绑定的 `evidence` 附件；宣传取证仅图片，办理/违规允许图片或视频，禁止文档 |
- **字段归一**: 与所选 `type` 无关的字段强制写 `NULL`（宣传 → 清空举报类字段；办理/违规 → 清空宣传类字段；违规 → 清空 `related_clause`）。
- **响应**:
```json
{ "code": 200, "msg": "新增成功", "success": true }
```

### 10.4 更新取证收集记录

- **URL**: `/api/sc/system/sc_qzsj/{row_id}`
- **Method**: `PUT`
- **权限**: 按记录当前 `type` 校验 `system:sc_qzsj_{propaganda|handling|violation}:edit`
- **描述**: 仅更新传入字段。按记录当前 `type` 过滤无关字段。传入 `attachment_file_ids` 时整体替换绑定关系（同样按当前 `type` 校验数量与类型）。
- **请求体**（JSON，所有字段可选）:
```json
{
  "location": "调整后的取证地点",
  "feedback": "补充说明",
  "review_remark": "复核",
  "attachment_file_ids": ["3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8"]
}
```
- **错误码**:
  - `success:false, msg:"修改失败，数据不存在"`：目标记录不存在或已删除
  - `success:false, msg:"修改失败，无更新数据"`：请求体为空
- **响应**:
```json
{ "code": 200, "msg": "修改成功", "success": true }
```

### 10.4.1 自动审核口径：视频一律不参与

弃降（`sc_qjgl`）的 OCR 自动审核由 Functions_web 后台线程每 30 秒扫描一次「待处理」工单，**视频一律不纳入自动审核**：

- 视频单独存在 `sc_qjgl.video_path`（不在 `image_paths` 里），审核前会与 `image_paths` 一起解析，**统一归入 skipped，不送 OCR**。
- **只有视频**（`image_paths` 为空且 `video_path` 有值）→ 直接转「待管理员审批」，退回原因写「该工单现场材料仅包含视频，视频不参与自动审核，已转人工核对」，**不重试、不记为识别失败**。
- **图片 + 视频** → 只对图片做 OCR，视频忽略。
- 图片本身若 OCR 失败，才走「现场照片识别失败（格式不支持或文件损坏）」的 3 次重试后转人工。

> 蓄水（`sc_ckxs`）侧同样不识别视频（`detect_media_kind` 判定），因该表无视频字段，实际不会出现。

### 10.5 审查取证收集记录

- **URL**: `/api/sc/system/sc_qzsj/{row_id}/review`
- **Method**: `POST`
- **权限**: 按记录 `type` 校验 `system:sc_qzsj_{propaganda|handling|violation}:edit`
- **描述**: 标记已审查或退回未审查。审查人由服务端推断，不接受客户端指定。
- **请求体**:
```json
{ "review_remark": "凭证清晰，通过", "reviewed": true }
```
- **字段说明**:
  | 字段 | 类型 | 必填 | 说明 |
  | :--- | :--- | :--- | :--- |
  | `review_remark` | string | 否 | 审查备注，≤1000 字符 |
  | `reviewed` | bool | 否 | 默认 `true`；传 `false` 时退回为 `submitted` 并清空审查人/审查时间 |
- **响应**:
```json
{ "code": 200, "msg": "审查成功", "success": true }
```

### 10.6 删除取证收集记录

- **URL**: `/api/sc/system/sc_qzsj/{ids}`
- **Method**: `DELETE`
- **权限**: 逐条按记录 `type` 校验 `system:sc_qzsj_{propaganda|handling|violation}:remove`
- **描述**: **物理删除**记录（`DELETE` 行，不可恢复），并**同时回收其绑定附件**：
  1. 附件 `sc_collection_file.status` 置 `deleted`、写 `deleted_at`；
  2. 删除 `sc_collection_file_bind` 绑定行；
  3. 以上两步与记录删除在**同一事务**内完成，事务提交后删除磁盘文件（含视频）。

  物理文件删除失败只记录日志，不回滚已成功的业务删除。工单编号由 `sc_collection_receipt_seq` 独立计数，删除记录不影响编号连续性。
- **参数**:
  - `ids`: 需要删除的主键 ID 列表，多个以逗号分隔。仅处理仍存在的记录。
- **响应**:
```json
{ "code": 200, "msg": "删除成功，共 1 条", "success": true }
```
- **错误码**:
  - `success:false, msg:"删除失败，ID为空"`：未传入有效 ID
  - `success:false, msg:"删除失败，ID格式错误"`：ID 非整数

> 当前前端 `QzsjPanel` 只发起单条删除（`DELETE /{id}`），后端同时兼容多 ID 逗号分隔。

### 10.7 导出取证收集（后端补充，当前前端未调用）

- **URL**: `/api/sc/system/sc_qzsj/export`
- **Method**: `POST`
- **权限**: 按请求体 `type` 校验对应 `system:sc_qzsj_{propaganda|handling|violation}:list`；未传 `type` 时任一类型均可
- **描述**: 导出为 Excel 文件流（二进制响应，非 JSON）。

### 10.8 数据模型

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键（只读） |
| `receipt_no` | string | 工单编号 `sc_qzsj_YYYYMMDDHHmmssNN`，唯一，服务端生成 |
| `type` | string | `propaganda` / `handling` / `violation` |
| `type_label` | string | 类型中文名（`宣传取证` / `办理取证` / `违规取证`） |
| `status` | string | `submitted`（待审查）/ `reviewed`（已审查） |
| `collected_at` | datetime | 取证时间（`YYYY-MM-DD HH:mm`） |
| `category` | string? | 宣传类别（仅宣传取证） |
| `location` | string? | 取证地点（宣传取证必填） |
| `feedback` | string? | 现场反馈 |
| `reported_from` | string? | 举报来源 `DX` / `LT`（办理/违规） |
| `report_type` | string? | 举报类型（办理/违规） |
| `appeal_number` | string? | 申诉号码（办理/违规） |
| `report_problem` | string? | 举报问题说明（办理/违规） |
| `evidence_point` | string? | 凭证定位要点（办理/违规） |
| `related_clause` | string? | 相关条例原文（仅办理取证） |
| `created_by` | int | 提交人用户 ID |
| `created_by_name` | string | 提交人姓名快照 |
| `created_by_phone` | string | 提交人手机号快照 |
| `branch_name` | string? | **所属部门** — 提交人所属 4 级部门树全路径；服务端按手机号自动填充，客户端不可指定 |
| `submitted_at` | datetime | 提交时间 |
| `reviewed_by` | int? | 审查人用户 ID |
| `reviewed_by_name` | string? | 审查人姓名快照 |
| `reviewed_at` | datetime? | 审查时间 |
| `review_remark` | string? | 审查备注 |
| `attachment_count` | int | 当前绑定附件数量（实时聚合） |
| `attachments` | array | 附件元信息列表，元素结构见 [§11.2](#112-附件元信息结构) |
| `attachment_paths` | string? | 业务表冗余快照（JSON 字符串） |
| `deleted_at` | datetime? | 软删除时间 |
| `created_at` / `updated_at` | datetime | 创建 / 更新时间 |

---

## 11. 收集附件（sc_collection）

蓝军收集与取证收集共用的附件能力。**附件本身由 Functions_web 上传与落盘**，Dash 管理端只提供同源读取代理，避免前端遇到跨域和鉴权问题。

### 11.1 读取附件内容（同源代理）

- **URL**: `/api/sc/system/sc_collection/file/{file_id}`
- **Method**: `GET`
- **鉴权**: Session Cookie（由 `LoginService.get_current_user` 校验），无单独权限码
- **描述**: 读取附件原始内容，替代 Functions_web 的签名链接与 Bearer 下载：
  - 图片、视频返回 `Content-Disposition: inline`，浏览器直接渲染（`<img>` / `<video>` 可用）
  - 文档返回 `Content-Disposition: attachment`，点击即下载
  - 支持 HTTP `Range`（`206 Partial Content`），`<video>` 可拖动进度条；非法 Range 返回 `416`
- **响应头**: `Cache-Control: private, max-age=600`、`Accept-Ranges: bytes`、`Content-Disposition`、`Content-Type`（取上传时记录的 MIME）
- **错误码**:
  - `404`：附件索引不存在，或索引存在但磁盘文件已丢失
  - `416`：请求的字节范围不合法
- **前端用法**: `LjsjApi` / `QzsjApi` 归一化附件时用 `buildApiUrl(entry.path)` 生成预览地址，图片走 `PhotoPreviewGallery`、文档走 `<a href>` 下载。

### 11.2 附件元信息结构

`attachments` 数组元素与上传响应一致：

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `file_id` | string | 对外不透明 ID（UUID hex），前端只认这个 |
| `name` | string | 展示文件名 |
| `size` | int | 字节数 |
| `type` | string | `image` / `video` / `document` |
| `mime_type` | string | MIME 类型 |
| `category` | string | `intel`（蓝军）/ `evidence`（取证） |
| `uploaded_at` | datetime | 上传时间 |
| `path` | string | 预览路径，形如 `/api/sc/system/sc_collection/file/{file_id}` |

> 磁盘路径与 `storage_key` **绝不对外返回**。附件的上传、限额校验、签名链接与过期清理只在 Functions_web 侧，参见其 `api.md` 第 21.C 节。

### 11.3 附件回收

记录删除为**物理删除**（`DELETE` 行）。附件有两条回收路径，均遵循「先改库、后删文件」：

1. **随记录删除**：管理端删除蓝军/取证记录时，其全部绑定附件在同一事务内 `status='deleted'`、写 `deleted_at`、删除绑定行，事务提交后删除磁盘文件（见 §9.6、§10.6）。
2. **过期未绑定清理**：由 Functions_web 后台任务处理，Dash 侧不参与。

`status` 取值：`unbound`（已上传未绑定）/ `bound`（已绑定记录）/ `deleted`（已回收，`deleted_at` 非空）。`deleted` 附件不再可读，也不再参与任何查询。

> 业务表的 `deleted_at` 列仍保留在表结构中，但删除时不再写入（恒为 `NULL`）；列表/详情查询中的 `deleted_at IS NULL` 过滤保留，无害。

---

## 12. 当前前端接口覆盖与维护规则

### 12.1 模块覆盖

| 前端模块 | Dash 路径 | 当前能力 |
| :--- | :--- | :--- |
| `CkxsApi` | `/api/sc/system/sc_ckxs` | 列表、新增、更新状态/内容、删除；文件预览走鉴权下载路径 |
| `QjglApi` | `/api/sc/system/sc_qjgl` | 列表、新增、更新状态/内容、删除、图片预览；当前无视频字段和上传接口 |
| `XcbjApi` | `/api/sc/system/sc_xcbj` | 列表、详情、新增、更新、批量删除 |
| `LjsjApi` | `/api/sc/system/sc_ljsj` | 列表、新增、更新、审查（标记/退回）、单条删除；附件走 `/api/sc/system/sc_collection/file/{file_id}` 同源代理 |
| `QzsjApi` | `/api/sc/system/sc_qzsj` | 列表、新增、更新、审查（标记/退回）、单条删除；附件同上 |
| `TaskListApi` / `ScWifiTasklistApi` | `/api/sc/system/sc_wifi_tasklist` | 列表、详情、新增、更新、删除、任务点位、触客进度 |
| `WifiDataApi` / `ScWifiDataApi` | `/api/sc/system/sc_wifi_data` | 分页/全量读取、详情、同步摘要、增改删、状态更新、批量导入 |
| `UserApi` | `/api/sys/system/user`、`/api/sys/system/dept`、`/api/sc/system/dept_user` | 用户、部门、导入导出、派发候选人、自助改密 |
| `AuthorizationApi` | `/api/sys/system/authorization` | 身份、页面/表单权限、数据范围、当前访问范围 |
| `AppAuthorizationApi` | `/api/sys/system/auth-manage` | 应用列表、用户授权列表、授权开关 |
| `LoginApi` | `/api/sys/*` | 验证码、公钥、RSA 登录、MFA、会话信息、路由、登出 |

### 12.2 “当前调用”与“后端补充”的边界

- 表格中明确写“当前前端未调用”的接口属于后端补充能力，例如 `POST /api/sc/system/sc_wifi_data/cache/clear`、`POST /api/sc/system/sc_ljsj/export`、`POST /api/sc/system/sc_qzsj/export` 和 §8.1～§8.4。
- 仅出现在 Markdown、但未出现在当前前端代码中的业务细节应保留为补充说明，除非与实际请求方法、路径、字段或安全机制硬冲突。
- 新增接口时优先通过 `app/Api/shared/ApiBaseClient.ts` 的高层方法调用；只有文件下载、Multipart、需要完整响应或特殊重试时才直接使用 `encryptedFetch`。
- `encryptedFetch` 的名称不代表请求体会被加密；判断传输格式必须以当前实现为准。
- SC 业务路径统一归属 Dash 管理端。不要在本文件重新引入其他后端分流、上传或自动审核路径。
- 附件上传与签名链接属于 Functions_web 职责（`/sc_collection/files/upload` 等），**不要**在 SC 前端文档中新增此类路径；Dash 只保留 §11.1 的读取代理。

---

## 13. 数据报表与收集管理的三级选项卡权限

数据报表与收集管理都以「三级选项卡」为最小授权单元。选项卡列表在前端只维护一份，侧边栏与身份授权页均从它派生，新增选项卡不需要再改两套结构。

### 13.1 单一数据源

- 文件：`common/Layout/dataReportNav.ts`
- `DATA_REPORT_GROUPS`：场景化（触客蓄水 / 弃降管理 / 现场办结）、非场景化（触客蓄水 / 弃降管理）
- `COLLECTION_TABS`：蓝军收集 / 宣传取证 / 办理取证 / 违规取证
- 派生导出：`DATA_REPORT_FORM_KEYS`、`COLLECTION_FORM_KEYS`、`THIRD_LEVEL_FORM_NAMES`
- 使用方：`common/Layout/SideNav.tsx`（侧边栏）、`app/PermissionManagement/navigation.ts`（权限页）

新增一个三级选项卡的步骤：

1. 在 `DATA_REPORT_GROUPS` 或 `COLLECTION_TABS` 追加一条，包含 `key`、`label`、`icon`、`formKey`；
2. 在 Dash 后端 `config/menu_registry.py` 的 `SYSTEM_FORM_TAB_MAP` 注册同一 `formKey`（并在 `SYSTEM_FORM_MENU_PERMS` 指定它自己的 perms）；
3. 若该选项卡需要独立数据边界，在控制器中调用相应的权限校验函数。

侧边栏与权限页 UI 会自动出现新项，无需额外改动。

### 13.2 权限键对照表

| 侧边栏位置 | 权限页显示名 | form_key | perms 前缀 |
| :--- | :--- | :--- | :--- |
| 数据报表 › 场景化 › 触客蓄水 | 场景化触客蓄水 | `sc_ckxs_form` | `system:sc_ckxs` |
| 数据报表 › 场景化 › 弃降管理 | 场景化弃降管理 | `sc_qjgl_form` | `system:sc_qjgl` |
| 数据报表 › 场景化 › 现场办结 | 场景化现场办结 | `sc_xcbj_form` | `system:sc_xcbj` |
| 数据报表 › 非场景化 › 触客蓄水 | 非场景化触客蓄水 | `sc_non_scenario_ckxs_form` | `system:sc_non_scenario_ckxs` |
| 数据报表 › 非场景化 › 弃降管理 | 非场景化弃降管理 | `sc_non_scenario_qjgl_form` | `system:sc_non_scenario_qjgl` |
| 收集管理 › 蓝军收集 | 蓝军收集 | `sc_ljsj_form` | `system:sc_ljsj` |
| 收集管理 › 宣传取证 | 宣传取证 | `sc_qzsj_propaganda_form` | `system:sc_qzsj_propaganda` |
| 收集管理 › 办理取证 | 办理取证 | `sc_qzsj_handling_form` | `system:sc_qzsj_handling` |
| 收集管理 › 违规取证 | 违规取证 | `sc_qzsj_violation_form` | `system:sc_qzsj_violation` |

每个前缀配套 `list` / `query` / `add` / `edit` / `remove` 五个 action，后缀与 `CheckUserInterfaceAuth` 中的传统命名保持一致。

### 13.3 显示开关

- 权限页每个 form 分组头部有一个开关，文案为「已显示 / 已隐藏」。
- 开关状态不单独存储，直接由「该 form 是否有任一启用的 action」推导，避免两套状态不一致。
- 打开：四个 action 全部置 `0`；关闭：全部置 `1`（`handleToggleFormEnabled` 顺序提交）。
- 想实现「只读可见」时：先打开开关，再手动取消新增 / 修改 / 删除，仅保留查询。

### 13.4 前端过滤与联动

- 过滤函数：`isThirdLevelTabVisible`、`filterDataReportGroups`、`filterCollectionTabs`；空分组自动不渲染。
- 数据流：`AppShell` 拉取 `my-access.forms` → `formPermissions` → `Layout` → `SideNav`。
- 权限未加载（`null`）时不过滤，避免菜单闪空。
- 保存权限后由 `app/Api/AuthorizationApi/accessEvents.ts` 广播变更，`AppShell` 重新拉取，侧边栏即时变化。
- 当前激活的选项卡被关闭时，自动切换到同组第一个可见项；收集管理全部关闭时退回数据报表。

### 13.5 后端鉴权与迁移

- 接口级校验：`module_admin/aspect/scope_perm_auth.py`
  - `resolve_wifi_scope_permission`：按 `wifi_scope` 校验场景化 / 非场景化列表权限，未指定时按实际权限收窄。
  - `ensure_record_wifi_scope_permission`：按记录 `wifi_data_id` 是否为空校验详情 / 新增 / 编辑 / 删除。
  - `ensure_qzsj_type_permission`：按取证 `type` 校验宣传 / 办理 / 违规。
- 存量角色兼容：`ensure_split_scope_permissions_once` 在首次启动时把旧 perms 按 action 复制到新 perms，写入 `sys_config['sys.migration.scopeFormSplit']` 后不再重复，避免重启回滚管理员取消的勾选。
- tab 可见性兜底：`sys_auth_service._resolve_enabled_tabs` 会叠加子表单权限判断，避免取消单个选项卡时连带隐藏整个菜单并让权限页整体置灰。
- 隐藏权限载体菜单（`visible=1`）只用于承载 perms，不会出现在菜单树；其 `identity_grants` 必须为空，否则每次启动会把已取消的权限重新授回。

### 13.6 Tab 容器权限（为什么必须与表单权限分开）

一个 Tab 下挂多个三级选项卡时，**Tab 自身不能与任何表单共用 perms**，否则会踩两个坑：

1. **无法单独禁用**：后端在禁用前会做「共享 perms 保护」——把待删的 `menu_id` 与其它已启用 Tab 的 `menu_id` 求交集，重叠即拒绝保存，报错文案为「无法单独禁用 xxx，因为它与以下已启用的 Tab 共享菜单权限」。
2. **连带关闭**：即使绕过校验直接删，`sys_role_menu` 按 `menu_id` 存储，删一次会把共用该记录的 Tab 一起关掉。

因此 `collection_management` 使用**独立容器键** `system:sc_collection_menu:list`，只表达「这个 Tab 可以被访问」，真实接口权限由各三级选项卡的隐藏菜单承载：

| 用途 | perms | 承载菜单 |
| :--- | :--- | :--- |
| Tab 容器（是否可见） | `system:sc_collection_menu:list` | 收集管理（C，visible=0） |
| 蓝军收集（真实接口） | `system:sc_ljsj:*` | 蓝军收集权限（C，visible=1） |
| 宣传取证（真实接口） | `system:sc_qzsj_propaganda:*` | 宣传取证权限（C，visible=1） |
| 办理取证（真实接口） | `system:sc_qzsj_handling:*` | 办理取证权限（C，visible=1） |
| 违规取证（真实接口） | `system:sc_qzsj_violation:*` | 违规取证权限（C，visible=1） |

配套的注册表约束：

- 容器菜单必须显式写 `"form_key": None` 与 `"button_defs": []`。
  - 缺 `form_key` 显式值会从 perms 派生出多余表单键（如 `sc_collection_menu_form`）；
  - 缺 `button_defs` 显式值会从 perms 自动派生一批无用按钮。
- 容器菜单的 `path` 必须与 `tab_key` 一致，否则动态 schema 扫描会把同一路径再识别成一个空 Tab（历史问题：多出一个 `sc_collection`）。
- 隐藏权限载体菜单的 `path` 也要指向所属 Tab 的 `tab_key`，同理避免重复 Tab。

一次性迁移（`ensure_collection_perm_split_once`）负责把存量角色的 `system:sc_ljsj:*` 授权映射到新隐藏菜单，并补偿 `query → :list` 的归属，避免权限页「查询」显示为未启用。
