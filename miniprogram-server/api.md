# Functions_web API 接口文档

本文档详细说明了 `/root/diaofuyuan/backend/Functions_web` 项目的所有 API 接口及其用途。

## 基础信息
- **Base URL**: `https://www.example.com/api` (生产 HTTPS 入口) / `http://127.0.0.1:36474` (后端原始端口)
- **Content-Type**: `application/json`
- **接口缓存**: 文档中的“使用缓存”指接口响应缓存（Redis + FastAPICache）。
- **数据安全**: 
  - **全局鉴权**: 启用 `AuthGuardMiddleware`。除 `/auth/*`（认证）和 `/data/*`（静态资源）外，所有接口强制要求 `Authorization: Bearer <token>` 头部，否则返回 `401`。
  - **免全局鉴权路径（端点内部自行校验）**: `/apps/*`（应用目录，可选鉴权）、`/sc_ckxs/files/*`、`/sc_qjgl/files/*`、`/sc_collection/files/*`（媒体/附件，`<img>`/`<video>` 无法携带请求头，端点内部校验 `?token=` 或短期签名）。
  - **AES 加密**: 支持全局 AES-128-CBC 加密。
  - **Redis 加固**: Redis 仅允许本地访问，且后端拒绝非本地 Redis 连接。
  - **Key/IV**: 由后端与小程序端共同约定（16 位 Key + 16 位 IV）。如需更换，必须两端同步。
  - **启用开关**: 受后端 `.env` 中的 `ENABLE_ENCRYPTION=true` 控制。
  - **加密标识**: 响应头中包含 `X-Content-Encrypted: true` 表示该报文已加密。
  - **支持范围**: 
    - **POST/PUT/PATCH**: 请求体必须为 `{"payload": "..."}` 格式。
    - **GET**: 支持加密参数解密（针对 `payload` 查询参数）。
    - **响应**: 所有 JSON 响应均会自动包装为 `{"payload": "..."}`。
    - **流式响应 (SSE)**: **目前强制关闭加密**，采用明文传输以确保小程序端 SSE 流式显示的兼容性。
  - **AI 对话调用方式**:
    - 小程序端必须调用本项目 HTTPS 入口（例如 `POST https://www.example.com/api/ai/chat/stream`）
    - 后端再按 `.env` 中的 `OPENAI_BASE_URL` 转发到上游 AI 服务（允许上游为 HTTP，无需小程序直连）

---

## 1. 用户认证模块 (Auth)
负责用户的登录、会话管理、在线状态统计及令牌旋转安全机制。

所有认证/刷新接口均包含 **限流机制 (Rate Limiting)**，触发时返回 `429 Too Many Requests`。

### 1.1 令牌模型与安全机制
- **标准双令牌结构**:
  - **access_token**: 短期 JWT（默认 15 分钟），包含用户 ID，用于 API 鉴权。
  - **refresh_token**: 长期随机串（7 天），存储于数据库（SHA256 哈希）。
  - **旋转机制 (Rotation)**: 每次调用 `/auth/refresh` 都会销毁旧 refresh_token 并签发全新的一对令牌。
  - **多设备支持**: 每个设备/浏览器登录都会生成独立的会话。
  - **设备指纹绑定**: refresh token 绑定 device_id，设备不匹配时撤销该用户所有会话返回 403。
- **状态码约定**:
  - `401 Unauthorized`: `access_token` 已过期或无效。前端应拦截并尝试调用 `/auth/refresh` 自动续期。
  - `403 Forbidden`: `refresh_token` 无效、已撤销或存在安全风险（如设备不匹配）。前端应强制清除缓存并跳转登录页。
  - `429 Too Many Requests`: 请求频率过高。

### 1.2 安全机制（Challenge-Response + RSA 公钥加密）
为提高系统安全性，后端提供 Challenge-Response 防重放机制和 RSA 公钥加密，替代前端固定密钥。

#### 1.2.1 获取挑战令牌 (Challenge)
- **URL**: `/auth/challenge`
- **Method**: `POST`
- **描述**: 在每次敏感操作（登录/发验证码）前调用，获取一次性挑战令牌。前端携带 `challenge_id` + `nonce` 发起后续请求，服务端原子性校验一次性消费、过期时间、IP 一致性。
- **安全特性**:
  - 每一个 challenge 只能使用一次（Redis Lua 原子 GET+DEL）
  - 有效期 2 分钟，过期自动失效
  - 校验请求 IP 与获取 challenge 的 IP 是否一致（防跨 IP 重放）
  - 每个 IP 每分钟最多获取 30 次挑战
- **请求体**: 无
- **响应**: `ChallengeResponse`
```json
{
  "challenge_id": "abc123...",
  "nonce": "a1b2c3d4...",
  "expires_at": "2025-06-28T12:02:00Z"
}
```
- **前端集成**:
  1. 调用 `/auth/challenge` 获取 `{challenge_id, nonce, expires_at}`
  2. 在登录/发验证码请求体中附加 `challenge_id` 和 `nonce` 字段
  3. 旧的 `X-Signature` Header 方式已废弃，前端应尽快升级

#### 1.2.2 获取 RSA 公钥
- **URL**: `/auth/publickey`
- **Method**: `GET`
- **描述**: 获取服务端当前活跃的 RSA 公钥，用于前端加密敏感字段（如密码）。前端使用此公钥加密密码后提交密文，服务端使用私钥解密。
- **安全特性**:
  - 私钥仅存服务端，永不对外暴露
  - 支持密钥轮换（通过 `kid` 识别），默认 30 天轮换
  - 替代前端固定 AES Key/IV（反编译后不再可伪造密码）
  - 公钥为标准 PEM 格式（`-----BEGIN PUBLIC KEY-----` ... `-----END PUBLIC KEY-----`）
- **加密算法**: RSA（PKCS#1 v1.5 padding），与前端 jsencrypt 默认加密方式一致。
- **请求体**: 无
- **响应**: `PublicKeyResponse`
```json
{
  "kid": "rsa-a1b2c3d4e5f6a7b8",
  "public_key": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
  "alg": "RSA-OAEP-256",
  "expires_at": "2025-07-28T00:00:00Z"
}
```
- **前端集成**:
  1. 调用 `GET /auth/publickey` 获取公钥和 `kid`
  2. 使用 RSA-OAEP-256 算法加密密码（需引入 `jsencrypt` 或小程序 RSA 库）
  3. 登录时将密文写入 `password_cipher` 字段，同时携带 `kid`

### 1.3 用户登录
- **手机号+密码登录**:
  - **URL**: `/auth/phone/login`
  - **Method**: `POST`
  - **描述**: 使用手机号和密码登录。支持限流（同手机号 1min/5次，同 IP 1min/20次）。密码字段支持三种方式（优先级从高到低）：
    - **RSA 公钥加密（推荐）**: `password_cipher` + `kid`
    - **旧 AES-GCM 加密（已废弃）**: `password` + Header `X-Password-Encrypted: true`
    - **明文密码（过渡）**: `password`
  - **安全字段**: `challenge_id`、`nonce`（推荐携带，逐步替代 X-Signature）
  - **请求体**: `PhoneLoginRequest`
  - **响应**: `AuthResponse` (access_token, refresh_token, expires_in, user)

- **微信登录**:
  - **URL**: `/auth/wechat/login`
  - **Method**: `POST`
  - **描述**: 使用微信 `js_code` 登录。该接口用于仅凭微信身份完成登录/注册场景。支持限流（同 IP 1min/20次）。
  - **请求体**: `WeChatLoginRequest`
  - **说明**: 与微信手机号登录分离保留，正式生产入口统一为 `https://www.example.com/api/auth/wechat/login`，不得通过 3xx 跳转切换域名。

- **微信手机号登录**:
  - **URL**: `/auth/wechat/phone-login`
  - **Method**: `POST`
  - **描述**: 使用微信 `js_code` 和手机号授权 `phone_code` 登录。需要手机号已在系统中授权。当前小程序登录调用统一使用该接口。支持限流（同 IP 1min/20次）。
  - **请求体**: `WeChatPhoneLoginRequest`
  - **响应**: `AuthResponse`
  - **正式地址**: `https://www.example.com/api/auth/wechat/phone-login`
  - **约束**: API 请求必须直接返回业务响应，不允许返回 `301/302/307/308` 进行域名规范化跳转。
  - **错误码**:
    - `403 Forbidden`: 手机号未授权或已绑定其他微信账号

- **发送验证码**:
  - **URL**: `/auth/send-code`
  - **Method**: `POST`
  - **描述**: 向指定手机号发送短信验证码。验证码仅通过短信下发，接口响应绝不包含 verify_code。
  - **安全字段**: `challenge_id`、`nonce`（推荐携带）
  - **限流**: 同手机号 1min/1次，同 IP 1min/5次。

- **手机号+验证码登录**:
  - **URL**: `/auth/phone/code-login`
  - **Method**: `POST`
  - **描述**: 使用手机号和短信验证码登录。验证码校验后立即原子性消费（Redis Lua GET+DEL），防止重复使用。支持限流。
  - **安全字段**: `challenge_id`、`nonce`（推荐携带）
  - **响应**: `AuthResponse`

### 1.3 令牌刷新 (Token Refresh)
- **URL**: `/auth/refresh`
- **Method**: `POST`
- **描述**: 使用 `refresh_token` 换取新令牌。
- **请求体**:
```json
{
  "refresh_token": "...",
  "device_id": "设备唯一标识 (可选)"
}
```
- **安全逻辑**: 
  - 校验 `refresh_token` 的有效性。
  - 若提供 `device_id` 且与会话不匹配，将视为盗用风险，立即撤销该用户所有活跃会话并返回 `403`。

### 1.4 用户登出 (Logout)
- **URL**: `/auth/logout`
- **Method**: `POST`
- **描述**: 撤销当前设备/会话。
- **Header**: `Authorization: Bearer <access_token>`

### 1.3 更新用户信息
- **URL**: `/auth/update`
- **Method**: `PUT`
- **使用缓存**: 否
- **描述**: 更新当前已登录用户的信息。
- **Header**: `Authorization: Bearer <token>`
- **请求体**: `UpdateProfileRequest` (nickname, avatar_url, real_name, department, phone, sex, email, work_type)
- **响应**: `UserProfile`

### 1.3.1 上传头像
- **URL**: `/auth/avatar`
- **Method**: `POST`
- **使用缓存**: 否
- **描述**: 上传当前用户头像文件并更新到 `sys_user.avatar`，返回用户信息。
- **Header**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 头像图片文件 (image/*)
- **响应**: `UserProfile` (`avatar_url` 形如 `/data/avatar/<filename>`)
- **默认头像**: 未上传时服务端返回 `/data/avator/man.jpeg` 或 `/data/avator/woman.png`

### 1.4 修改密码
- **URL**: `/auth/change-password`
- **Method**: `POST`
- **使用缓存**: 否
- **描述**: 修改当前登录用户的密码。
- **Header**: `Authorization: Bearer <token>`
- **请求体**:
```json
{
  "old_password": "旧密码",
  "new_password": "新密码"
}
```
- **响应**:
```json
{
  "success": true,
  "message": "Password updated successfully"
}
```

### 1.5 后台强退 (Internal)
- **URL**: `/auth/force-logout`
- **Method**: `POST`
- **使用缓存**: 否
- **描述**: 由管理员后台调用的强退接口。支持按 `token` 或 `user_id` 清除会话。
- **请求体**: `{"token": "xxx", "user_id": "xxx"}`

### 1.6 身份检查 (Heartbeat)
- **URL**: `/auth/ping`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 用于前端（小程序）定时检查登录态。若 token 失效（如被后台强退）则返回 401。
- **请求头**: `Authorization: Bearer <token>`
- **推荐实现**: 小程序端建议使用 `setInterval` 每隔 3-5 秒调用此接口。若收到 401 响应，应清除本地缓存并跳转回登录页面。

### 1.7 获取当前用户信息
- **URL**: `/auth/me`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取当前已登录用户的信息。同时更新该用户的在线状态到 Redis.
- **请求头**: `Authorization: Bearer <token>`

### 1.8 获取在线人数
- **URL**: `/auth/online/count`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取当前在线人数（会先清理过期在线记录）。

### 1.9 获取全部用户信息列表
- **URL**: `/auth/users`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: **强制鉴权 + 管理员权限**。小程序普通用户（user_type="00"）访问将返回 403。
- **描述**: 获取 `sys_user` 表中所有未被删除用户的完整信息列表（不包含任何密码字段）。
- **角色说明**: 用户的“管理员/普通用户”等身份来自 `sys_user_role`（关联 `sys_role`），接口会聚合返回 `role_ids/role_names` 等字段。
- **鉴权**: `Authorization: Bearer <access_token>`
- **加密**: 支持全局 AES 加密机制（参考文档开头说明），在生产环境或需要时可通过：
  - 设置后端环境变量 `ENABLE_ENCRYPTION=true`；或
  - 在请求头中添加 `X-Content-Encrypted: true` 并使用统一加解密协议。
- **参数**: 无
- **响应**: `SysUserListResponse`
- **响应结构**:
```json
{
  "total": 2,
  "items": [
    {
      "id": 1,
      "dept_id": 10,
      "username": "admin",
      "nickname": "管理员",
      "real_name": "张三",
      "phone": "13800000000",
      "email": "admin@example.com",
      "sex": "0",
      "avatar_url": "",
      "wechat_openid": null,
      "department": "信息科技部",
      "user_type": "00",
      "work_type": "0",
      "status": "0",
      "del_flag": "0",
      "role_ids": [1],
      "role_names": ["超级管理员"],
      "roles": "超级管理员",
      "primary_role_id": 1,
      "primary_role_name": "超级管理员",
      "login_ip": "127.0.0.1",
      "login_date": "2024-01-01T12:00:00",
      "create_by": "system",
      "created_at": "2024-01-01T10:00:00",
      "update_by": "system",
      "updated_at": "2024-01-01T11:00:00"
    }
  ]
}
```

### 1.10 在线状态存储 (Redis)
- **Redis 实例**: `127.0.0.1:6379`
- **DB**: 2 (与 Dash-FastAPI-Admin 共享)
- **Keys**:
  - `wxapp:online_users`: ZSET，存储用户 ID 和最后活跃时间戳。用于统计在线人数。
  - `wxapp:online_info:<user_id>`: STRING (JSON)，存储会话详情。包括：
    - `session_id`: 会话编号 (wxapp_<user_id>)
    - `login_name`: 登录名称 (手机号/用户名)
    - `dept_name`: 部门名称 (固定为 "小程序端")
    - `ipaddr`: 登录 IP
    - `login_location`: 登录地点
    - `browser`: 浏览器类型
    - `os`: 操作系统
    - `login_time`: 登录时间
    - `token_id`: 当前使用的 JWT Token

---

## 1.11 单聊消息模块 (Chat)

用于微信小程序的单聊消息发送/接收与会话列表。接口默认走全局鉴权（`Authorization: Bearer <token>`），并支持全局 AES 加密机制（如启用）。

- **消息保留策略**：默认保留 30 天，超过 30 天的消息会由后台定时任务自动删除（可通过环境变量 `CHAT_MESSAGE_RETENTION_DAYS` 调整）。
- **时间字段契约**：所有时间字段（如 `created_at` / `updated_at` / `revoked_at`）统一返回 ISO 8601 且带时区偏移量，默认 `+08:00`（可通过环境变量 `APP_TIMEZONE` 调整）。`start_time` / `end_time` 若不带时区偏移量，则按 `APP_TIMEZONE` 解释。

### 1.11.1 会话列表
- **URL**: `/chat/sessions`
- **Method**: `GET`
- **描述**: 按 `updated_at` 倒序返回当前用户的会话列表，包含对方昵称/头像与未读数。
- **参数**:
  - `page`: 页码（默认 1）
  - `size`: 每页数量（默认 20，最大 100）
- **性能**: 最近 20 个会话会短 TTL 缓存，发送消息后自动失效。

### 1.11.2 创建/恢复会话
- **URL**: `/chat/sessions/{peer_id}`
- **Method**: `POST`
- **描述**: 确保“当前用户-对方用户”仅存在一条会话记录（软删除会恢复）。

### 1.11.3 删除会话（软删）
- **URL**: `/chat/sessions/{session_id}`
- **Method**: `DELETE`
- **描述**: 仅对当前用户的会话生效（不影响对方会话），并清零未读数。

### 1.11.4 发送消息
- **URL**: `/chat/messages`
- **Method**: `POST`
- **描述**: 校验收发者均为系统用户；对消息内容做敏感词过滤；写入消息表并更新双方会话的最后消息与未读数；发送成功后尝试 WebSocket 实时推送。
- **请求体**:
```json
{
  "to_user_id": 2,
  "content": "你好"
}
```
- **安全**:
  - 对发送频率进行 Redis 限流
  - 命中敏感词后标记 `is_sensitive=true`，接收方仅看到屏蔽内容，避免违规传播

### 1.11.5 拉取消息（接收）
- **URL**: `/chat/messages`
- **Method**: `GET`
- **描述**: 支持分页与时间范围查询；返回消息列表后，会把当前用户在该会话内的未读消息标记为已读，并重置会话未读数。
- **参数**（二选一定位会话）:
  - `session_id`: 会话 ID
  - `peer_id`: 对方用户 ID
- **分页**:
  - `page`: 页码（默认 1）
  - `size`: 每页数量（默认 20，最大 100）
- **时间范围**（可选）:
  - `start_time`: ISO 时间
  - `end_time`: ISO 时间

### 1.11.6 撤回消息（2 分钟内）
- **URL**: `/chat/messages/{message_id}/revoke`
- **Method**: `POST`
- **描述**: 仅发送者可撤回；超过有效期返回错误；撤回会记录操作日志，并通过 WebSocket 推送撤回事件。

### 1.11.7 删除消息（软删）
- **URL**: `/chat/messages/{message_id}`
- **Method**: `DELETE`
- **描述**: 仅对操作者生效（发送者/接收者分别有独立删除标记），并记录操作日志。

### 1.11.8 WebSocket 实时推送
- **URL**: `/ws/chat?token=<access_token>`
- **描述**: 建连前校验 JWT；服务端定期发送心跳 `ping`；推送失败会写入离线队列，重连后补发。
- **推送事件**:
  - `chat_message`: 新消息
  - `chat_message_revoked`: 消息撤回

### 1.11.9 Redis Key 约定（Chat）
- `wxapp:sensitive_words` (SET): 敏感词库（可动态更新）
- `ws:online:<user_id>` (STRING): 用户在线与实例归属（TTL 60s）
- `ws:offline:<user_id>` (LIST): 离线消息队列（最多 500 条，TTL 7 天）
- `ws:push:<instance_id>` (PUBSUB): 多实例消息转发通道

### 1.11.10 环境变量（Chat）
- `CHAT_MESSAGE_RETENTION_DAYS`: 消息保留天数（默认 30）
- `CHAT_MESSAGE_RETENTION_INTERVAL_SECONDS`: 清理任务执行间隔（默认 6 小时）
- `CHAT_MESSAGE_RETENTION_BATCH_SIZE`: 每轮清理批次大小（默认 1000）

## 2. 应用权限模块 (Apps)
用于微信小程序前端获取”当前登录用户可访问的应用列表”，实现首页入口与功能页访问控制。权限数据由管理后台配置，本服务负责面向小程序端进行鉴权与聚合返回。

- **与管理后台的职责边界**:
  - 小程序应用授权使用 `sys_app + sys_app_permission`
  - 后台身份授权使用 `sys_auth`
  - 两者互不替代：`/apps/list` 只决定小程序首页应用是否可见，不控制 Dash 管理台侧边栏菜单、页面路由或按钮动作
- **稳定性 (2026-07 修复)**:
  - 管理后台 DAO 层已修复：按手机号查询权限时同步过滤 `status='0' AND del_flag='0'`，防止已删除/禁用用户的权限数据污染活跃用户
  - 本接口响应已添加 `Cache-Control: no-cache, no-store, must-revalidate, private`，防止小程序端缓存过期权限数据

### 2.1 获取当前用户应用列表（含授权状态）
- **URL**: `/apps/list`
- **Method**: `GET`
- **使用缓存**: 否（响应头已设置 `Cache-Control: no-cache`，小程序端实时获取最新权限）
- **鉴权**: **可选鉴权**。未登录时返回所有应用但 `authorized=false`（仅展示入口）；已登录时根据权限表判断 `authorized` 状态。
- **描述**: 获取当前登录用户可访问的应用分类与应用清单，每个应用附带 `authorized` 标志。
- **请求头**: `Authorization: Bearer <token>`（可选，登录后建议携带）
- **数据来源**:
  - `sys_app`: 应用定义（分类、图标、跳转动作、排序）
  - `sys_app_permission`: 用户应用权限（`status='0'` 启用，`status='1'` 禁用），以 `user_id` 关联 `sys_user`
- **默认策略**: 若 `sys_app_permission` 中无该用户对该应用的记录，则该应用默认 `authorized=false`（禁用）。
- **响应**:
```json
{
  “categories”: [
    { “id”: “0”, “name”: “市场”, “icon”: “...” }
  ],
  “appsByCategory”: {
    “0”: [
      { “id”: “remuneration”, “name”: “酬金”, “icon”: “...”, “tap”: “navigateToRemuneration”, “authorized”: true }
    ]
  }
}
```

### 2.1.1 蓝军收集 / 取证收集 应用注册（ljsj / qzsj）

`/sc_ljsj/`、`/sc_qzsj/`、`/sc_collection/*` 的业务接口在**应用授权**层面复用 `sys_app + sys_app_permission`，未注册或未授权一律返回 `403`（不会默认放行）。

| 项目 | 蓝军收集 | 取证收集 |
| :--- | :--- | :--- |
| 建议 `app_id` | `ljsj` | `qzsj` |
| 兼容旧 ID | `collection-intel` | `collection-evidence` |
| `app_name` | 蓝军收集 | 取证收集 |
| `category_id` / `category_name` | `0` / 市场 | `0` / 市场 |
| `tap_action`（页面路由） | `/pages/app/sc/LJSJ/index` | `/pages/app/sc/QZSJ/index` |

```sql
-- 可重复执行：按 app_id 判重，不会插入重复应用
INSERT INTO sys_app (app_id, app_name, category_id, category_name, icon, tap_action, sort)
VALUES ('ljsj', '蓝军收集', '0', '市场',
        '/static/heroicons/24/outline/flag-2563eb.svg',
        '/pages/app/sc/LJSJ/index', 10)
ON DUPLICATE KEY UPDATE
    app_name = VALUES(app_name), category_id = VALUES(category_id),
    category_name = VALUES(category_name), icon = VALUES(icon),
    tap_action = VALUES(tap_action);

INSERT INTO sys_app (app_id, app_name, category_id, category_name, icon, tap_action, sort)
VALUES ('qzsj', '取证收集', '0', '市场',
        '/static/heroicons/24/outline/clipboard-document-check-2563eb.svg',
        '/pages/app/sc/QZSJ/index', 11)
ON DUPLICATE KEY UPDATE
    app_name = VALUES(app_name), category_id = VALUES(category_id),
    category_name = VALUES(category_name), icon = VALUES(icon),
    tap_action = VALUES(tap_action);
```

授权记录写入 `sys_app_permission`（`status='0'` 启用，`status='1'` 禁用），与触客蓄水等现有应用使用同一套管理后台开关：

```sql
INSERT INTO sys_app_permission (user_id, app_id, status, create_time, update_time)
VALUES (:user_id, 'ljsj', '0', NOW(), NOW())
ON DUPLICATE KEY UPDATE status = '0', update_time = NOW();
```

- `/apps/list` 控制首页入口展示与 `authorized` 标记，**不能替代**业务接口的权限判断。
- 业务接口按 `app_id IN ('ljsj','collection-intel') OR tap_action = '/pages/app/sc/LJSJ/index'` 解析实际应用 ID，再校验 `sys_app_permission.status='0'`。
- 撤权或下架后，即使前端仍停留在表单页，上传、提交、查询都会被服务端拒绝。

### 2.2 切换应用授权状态
- **URL**: `/apps/authorize`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: **强制鉴权**。必须在 Header 中携带 `Authorization: Bearer <token>`。
- **描述**: ⚠️ 此接口仅供兼容保留，始终返回 403。应用授权仅由管理后台（`/dash-api/api/sys/system/auth-manage/toggle`）控制，小程序端不可自行修改权限。
- **响应**:
```json
{ “msg”: “应用授权仅由管理后台控制，请联系管理员” }
```
- **HTTP 状态码**: `403 Forbidden`

---

## 3. 酬金管理模块 (Remuneration)
提供对各类酬金数据的查询和统计功能。**注意：所有接口均需携带有效 Token，否则将返回 401。**

### 3.1 获取酬金记录总数
- **URL**: `/remunerations/count`
- **Method**: `GET`
- **使用缓存**: 是 (60秒)
- **描述**: 获取特定表的记录总数。
- **请求头**: `Authorization: Bearer <token>`
- **参数**:
  - `table`: 表名 (默认: "号卡酬金发展")
  - `county_name`: 区县名称 (可选)
  - `login_no`: 工号 (可选)
  - `id_no`: 号码 (可选)

### 3.2 获取酬金记录列表
- **URL**: `/remunerations/`
- **Method**: `GET`
- **使用缓存**: 是 (60秒)
- **描述**: 分页获取酬金记录。
- **请求头**: `Authorization: Bearer <token>`
- **参数**: ... (同前)

### 3.3 获取酬金记录详情
- **URL**: `/remunerations/{remuneration_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 根据 ID 获取单条酬金记录详情。
- **请求头**: `Authorization: Bearer <token>`

---

## 4. AI 对话模块 (AI)
提供基于 OpenAI 兼容接口的 AI 对话服务。

### 4.1 AI 流式对话
- **URL**: `/ai/chat/stream`
- **Method**: `POST`
- **使用缓存**: 否
- **描述**: 以 Server-Sent Events (SSE) 形式获取 AI 的实时流式回复。前端只需调用此接口，后端会根据 `.env` 配置自动处理 API URL/Key/Model。
- **请求体**:
  - `messages`: 消息列表 (role, content)
  - `model`: 模型名称 (可选，默认为 `.env` 中的 `OPENAI_MODEL_NAME`)
- **传输特性**: 
  - **明文传输**: 为了解决小程序端 `wx.request` 开启 `enableChunked` 时解密困难及网关缓冲区导致的问题，该接口**强制不加密**。
  - **Nginx 优化**: 后端已配置 `X-Accel-Buffering: no` 且该路由需禁用 Gzip，确保流式输出不被缓冲。
  - **数据格式**: `data: {"content": "部分回复内容"}\n\n`。
  - **结束标识**: `data: [DONE]\n\n`。

---

## 5. 系统管理模块 (System)
### 5.1 根路径欢迎信息
- **URL**: `/`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 检查 API 服务是否正常运行。

---

## 6. 通知公告模块 (Notice)
提供系统的通知公告查询功能，数据来源于 `sys_notice` 表。

### 6.1 获取通知公告列表
- **URL**: `/notices/`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取所有启用的通知公告列表。
- **响应**: `List[Notice]`
  - `notice_id`: 公告 ID
  - `notice_title`: 公告标题
  - `notice_type`: 公告类型 (1-通知, 2-公告)
  - **notice_content**: 公告内容 (已自动从二进制解码为 HTML 字符串，并经过白名单清洗：只保留安全标签如 p/b/i/a/img 等，移除 script/事件属性/危险 style/外链跳转)
  - `status`: 状态 (0-正常, 1-关闭)
  - `is_urgent`: 是否紧急 (0-正常, 1-紧急)
  - `create_by`: 创建者
  - `create_time`: 创建时间
  - `update_by`: 更新者
  - `update_time`: 更新时间
  - `remark`: 备注

### 6.2 获取通知公告详情
- **URL**: `/notices/{notice_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取单个通知公告的详细信息。
- **参数**:
  - `notice_id`: 通知公告 ID
- **响应**: `Notice`

---

## 7. 静态资源服务 (Static Resources)
提供系统所需的静态文件（如图片）访问功能。系统支持 **HTTPS (推荐)** 和 **HTTP (兼容)** 两种访问协议。

### 7.1 获取静态图片
- **URL**: `/data/img/{filename}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 直接通过文件名获取存放于服务器 `/root/diaofuyuan/backend/Functions_web/backend/data/img` 目录下的图片。
- **特性**: 
  - **无需加密**: 该接口跳过全局加密/解密中间件。
  - **无需 Token**: 该接口为公共静态资源，不校验登录态。
  - **多协议支持**: 支持通过域名直接访问，无需暴露内部端口。
- **示例**: 
  - **HTTPS (生产)**: `https://www.example.com/api/data/img/logo.png`
  - **HTTP (开发, 直连后端)**: `http://127.0.0.1:36474/data/img/logo.png`
  - **HTTP (开发, 经 Nginx 代理)**: `http://127.0.0.1:6474/data/img/logo.png`

### 7.2 获取用户头像
- **URL**: `/data/avatar/{filename}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 通过文件名获取存放于服务器 `/root/diaofuyuan/backend/Functions_web/backend/df_admin/upload_path/avatar` 目录下的用户头像。
- **特性**:
  - **无需加密**: 该接口跳过全局加密/解密中间件。
  - **无需 Token**: 该接口为公共静态资源，不校验登录态。
  - **多协议支持**: 支持通过域名直接访问，无需暴露内部端口。
- **示例**:
  - **HTTPS (生产)**: `https://www.example.com/api/data/avatar/xxx.png`
  - **HTTP (开发, 直连后端)**: `http://127.0.0.1:36474/data/avatar/xxx.png`
  - **HTTP (开发, 经 Nginx 代理)**: `http://127.0.0.1:6474/data/avatar/xxx.png`

### 7.3 获取办公终端维护故障图片
- **URL**: `/data/bgwh/imgs/{filename}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取办公终端维护模块上传的故障图片。文件落地于 `/root/diaofuyuan/backend/Dash-FastAPI-Admin-master/data/bgwh/imgs`，经 Nginx 静态服务对外提供访问。
- **特性**:
  - **无需 Token**: 公共静态资源，直接访问。
  - **由 Nginx 直接服务**: 不经过 FastAPI 应用层。
- **示例**: `https://www.example.com/api/data/bgwh/imgs/xxx.jpg`

### 7.4 获取办公终端维护故障视频
- **URL**: `/data/bgwh/video/{filename}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取办公终端维护模块上传的故障视频。文件落地于 `/root/diaofuyuan/backend/Dash-FastAPI-Admin-master/data/bgwh/video`，经 Nginx 静态服务对外提供访问。
- **特性**:
  - **无需 Token**: 公共静态资源，直接访问。
  - **由 Nginx 直接服务**: 不经过 FastAPI 应用层。
- **示例**: `https://www.example.com/api/data/bgwh/video/xxx.mp4`

---

## 8. 隐患整治追踪模块 (YwYhzz)
提供隐患整治追踪记录（`yw_yhzz` 表）的增删改查功能，数据来源于 `yw_yhzz` 表。**注意：所有接口均需携带有效 Token。**

### 8.1 获取记录列表
- **URL**: `/yw_yhzz/`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 分页获取隐患整治记录列表，按 ID 倒序排列。
- **请求头**: `Authorization: Bearer <token>`
- **参数**:
  - `skip`: 跳过记录数 (默认 0)
  - `limit`: 限制返回数 (默认 100)
- **响应**: `List[YwYhzz]`

### 8.2 获取记录详情
- **URL**: `/yw_yhzz/{yhzz_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **描述**: 获取单条隐患整治记录的详细信息。
- **参数**:
  - `yhzz_id`: 记录 ID
- **响应**: `YwYhzz`

### 8.3 新增隐患整治记录
- **URL**: `/yw_yhzz/`
- **Method**: `POST`
- **使用缓存**: 否
- **描述**: 创建一条新的隐患整治记录。
- **请求体**: `YwYhzzCreate` (支持下述所有可选字段)
- **响应**: `YwYhzz`

### 8.4 修改隐患整治记录
- **URL**: `/yw_yhzz/{yhzz_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **描述**: 修改现有的隐患整治记录（仅更新传入的字段）。
- **参数**:
  - `yhzz_id`: 记录 ID
- **请求体**: `YwYhzzUpdate` (可选字段集合)
- **响应**: `YwYhzz`

### 8.5 删除隐患整治记录
- **URL**: `/yw_yhzz/{yhzz_id}`
- **Method**: `DELETE`

### 8.6 上传现场打卡图片

- **URL**: `/yw_yhzz/uploadImage`
- **Method**: `POST`
- **认证**: 需要 Bearer Token
- **请求体**: `multipart/form-data`，字段 `file`（图片文件）
- **支持格式**: `image/jpeg`、`image/png`、`image/webp`
- **自动压缩**: 服务端 PIL 压缩至 2MB 以内
- **返回示例**:
  ```json
  { "url": "/xcx_data/yw/yhzz/1712345678_a1b2c3d4.jpg", "filename": "1712345678_a1b2c3d4.jpg" }
  ```
  > ⚠️ **安全提示（2026-08-05）**：Dash 管理后台已移除 `/xcx_data/yw/yhzz/` 的公开 StaticFiles 挂载。
  > 小程序端应使用鉴权下载端点 `GET /yw_yhzz/images/{filename}` 访问图片，
  > 不应通过返回的 `/xcx_data/...` URL 直链访问（该路径在管理后台侧已 404）。

### 8.7 查看现场打卡图片

- **URL**: `/yw_yhzz/images/{filename}`
- **Method**: `GET`
- **认证**: 需要 Bearer Token
- **返回**: 图片二进制流（`image/jpeg`）
- **使用缓存**: 否
- **描述**: 删除指定的隐患整治记录。
- **参数**:
  - `yhzz_id`: 记录 ID
- **响应**: `{"deleted": true, "id": yhzz_id}`

### 8.8 数据模型 (YwYhzz)
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID (自增) |
| `submitter_name` | `string` | 填报人姓名 |
| `submitter_grid` | `string` | 填报人所属网格 |
| `submitter_contact` | `string` | 填报人联系方式 |
| `customer_name` | `string` | 客户名称 |
| `dedicated_line_id` | `string` | 专线标识 |
| `dedicated_line_category` | `string` | 专线类别 |
| `hazard_location` | `string` | 隐患位置 |
| `hazard_big_category` | `string` | 隐患大类 |
| `hazard_category_1` | `string` | 隐患一类 |
| `hazard_category_2` | `string` | 隐患二类 |
| `hazard_category_3` | `string` | 隐患三类 |
| `hazard_category_4` | `string` | 隐患四类 |
| `protection_level` | `string` | 保障等级 |
| `fault_frequency` | `string` | 故障频次 |
| `hazard_cause` | `text` | 隐患问题原因 |
| `hazard_assessment` | `text` | 隐患评估 |
| `proposed_solution` | `text` | 拟定解决措施 |
| `hazard_receiver` | `string` | 隐患接单人 |
| `hazard_receiver_contact` | `string` | 隐患接单人联系方式 |
| `is_resolved` | `int` | 是否解决（0 否 / 1 是） |
| `site_check_in` | `string` | 现场打卡（图片路径，支持上传/压缩/查看） |
| `resolution_method` | `string` | 解决方式 |
| `resolution_time` | `datetime` | 解决时间 |
| `created_at` | `datetime` | 创建时间 |
| `updated_at` | `datetime` | 更新时间 |

---

## 9. 配置模块 (Config)
用于获取系统配置信息，如第三方服务的 API Key。

### 9.1 高德地图 Key 池与智能降级

后端维护一个高德地图 Key 池（支持 1~4 个 Key），按**最少使用**策略分配，每日自动重置计数。前端上报 Key 调用失败后，后端自动**临时降级**该 Key，后续请求跳过它。

#### 9.1.1 获取高德地图 API Key
- **URL**: `/config/map-key`
- **Method**: `GET`
- **使用缓存**: 否
- **加密传输**: 该接口支持全局 AES-128-CBC 加密。当后端开启加密或请求头包含 `X-Content-Encrypted: true` 时，响应将被包装在 `payload` 中。
- **鉴权**: **强制鉴权**。必须在 Header 中携带 `Authorization: Bearer <token>`。
- **描述**: 从 Key 池中按最少使用策略分配一个未超限、未被降级的 Key。如果所有 Key 今日配额均用完，返回 `503`。
- **响应**:
```json
{
  "amap_key": "66fea138ba04845d9f43358b44ae0620"
}
```
- **错误码**:
  | 状态码 | 说明 |
  |--------|------|
  | 503 | 所有 Key 今日配额已用完 |

#### 9.1.2 上报 Key 调用失败（智能降级）
- **URL**: `/config/map-key/report`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: **强制鉴权**。必须在 Header 中携带 `Authorization: Bearer <token>`。
- **描述**: 前端调用高德地图 API 失败后调用此接口上报故障 Key。触发条件：① HTTP 状态码 ≥400；② 高德地图返回 Key 相关业务错误（即使 HTTP 200），如 `infocode=10003`（调用量超限）、`10000`（key 不正确）、`10001`（key 未配置）。后端将该 Key 标记为"降级"状态，冷却期内（默认 300 秒）不再分配。
- **请求体**:
```json
{
  "key": "66fea138ba04845d9f43358b44ae0620"
}
```
- **响应**:
```json
{
  "ok": true
}
```

#### 9.1.3 前端集成指引

**触发 Key 切换的条件**（两条路，满足其一即切换）：

| 条件 | 判断方式 | 示例 |
|------|----------|------|
| HTTP 状态码 ≥400 | `res.statusCode >= 400` | 网络错误、服务端拒绝 |
| 高德地图业务错误码 | `res.data.infocode` 属于 Key 相关错误 | **10003**（调用量超限）、10000（key 不正确）、10001（key 未配置） |

**注意**：普通的业务错误（如地址不存在、参数无效等）**不应**触发 Key 切换。

```javascript
const MAX_RETRIES = 3; // 最多重试 3 次，避免无限循环

// 需要触发 Key 切换的高德地图错误码
const KEY_ERROR_CODES = [10000, 10001, 10003]; // key不正确 / key未配置 / 调用量超限

/**
 * 判断是否应切换 Key
 */
function shouldSwitchKey(res) {
  // 条件1: HTTP 4xx/5xx
  if (res.statusCode >= 400) return true;

  // 条件2: 高德地图返回 Key 相关错误（即使 HTTP 200）
  // 注意：高德 API 业务错误返回 HTTP 200，错误码在 body.infocode
  if (res.statusCode === 200 && res.data && KEY_ERROR_CODES.includes(Number(res.data.infocode))) {
    return true;
  }

  return false;
}

async function callMapAPI(params) {
  let mapKey = await fetchMapKey();

  for (let retry = 0; retry < MAX_RETRIES; retry++) {
    const res = await callAmapAPI(mapKey, params);

    // 正常返回 → 直接使用
    if (!shouldSwitchKey(res)) {
      return res;
    }

    // Key 故障 → 上报 + 切换 + 重试
    console.warn(`Key 失效 (infocode=${res.data?.infocode}, http=${res.statusCode})，切换备用 Key`);
    await reportBadKey(mapKey);
    mapKey = await fetchMapKey();
  }

  throw new Error('地图服务不可用，已重试 ' + MAX_RETRIES + ' 次');
}

async function fetchMapKey() {
  const { data } = await wxRequest.get('/config/map-key');
  return data.amap_key;
}

async function reportBadKey(key) {
  try {
    await wxRequest.post('/config/map-key/report', { key });
  } catch (_) {}
}
```

#### 9.1.4 降级策略

| 场景 | 行为 |
|------|------|
| 正常 | 按最少使用分配 |
| Key 被上报故障 | 跳过该 Key，冷却 300 秒（`AMAP_KEY_DEGRADE_SECONDS` 可配置） |
| 全部 Key 被降级 | 不跳过任何 Key，正常分配（可用性优先） |
| 全部 Key 超限 | HTTP 503 |
| Redis 不可用 | 返回第一个 Key（不计次数） |

#### 9.1.5 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `AMAP_KEY1` ~ `AMAP_KEY4` | - | 高德地图 Key，支持 1~4 个 |
| `AMAP_KEY_DAILY_LIMIT` | 5000 | 每个 Key 每天调用上限（高德个人开发者 5000/日） |
| `AMAP_KEY_DEGRADE_SECONDS` | 300 | Key 报错后降级冷却秒数 |

---

## 10. 我的工单 (MyWorkOrder)

本模块接口**强制要求加密传输**（需在 Header 中添加 `X-Content-Encrypted: true` 或后端全局开启加密）。

### 10.1 获取工单列表
- **URL**: `/my_workorders/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 必须加密（参考文档开头 AES 约定）
- **描述**: 分页获取工单列表，按数据层默认顺序返回。
- **参数**:
  - `skip`: 跳过记录数 (默认 0)
  - `limit`: 限制返回数 (默认 100)
- **响应**: `List[MyWorkOrder]`

### 10.2 获取单个工单
- **URL**: `/my_workorders/{id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 必须加密
- **描述**: 获取指定 ID 的工单详情。
- **错误码**:
  - `404`: `WorkOrder not found`
- **响应**: `MyWorkOrder`

### 10.3 创建工单
- **URL**: `/my_workorders/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 必须加密（请求体为 `{"payload":"..."}`）
- **描述**: 创建新的工单记录。
- **明文请求体（加密前示例）**:
```json
{
  "user_name": "张三",
  "user_phone": "18300000000",
  "card_name": "宽带报障卡",
  "order_count": 1
}
```
- **错误码**:
  - `400`: `WorkOrder create failed: ...`
- **响应**: `MyWorkOrder`

### 10.4 更新工单
- **URL**: `/my_workorders/{id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 必须加密（请求体为 `{"payload":"..."}`）
- **描述**: 更新指定 ID 的工单信息（仅更新传入的字段）。
- **错误码**:
  - `404`: `WorkOrder not found`
  - `400`: `WorkOrder update failed: ...`
- **响应**: `MyWorkOrder`

### 10.5 删除工单
- **URL**: `/my_workorders/{id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 必须加密
- **描述**: 删除指定 ID 的工单记录。
- **错误码**:
  - `404`: `WorkOrder not found`
  - `400`: `WorkOrder delete failed: ...`
- **响应**:
```json
{ "message": "WorkOrder deleted successfully" }
```

### 10.6 数据模型 (MyWorkOrder)
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID (自增) |
| `user_name` | `string` | 用户名字 |
| `user_phone` | `string` | 用户号码 |
| `card_name` | `string` | 卡片名字 |
| `order_count` | `int` | 工单数量 |

---

## 11. 集客商机模块 (JkSjxs)

提供集客商机（`jk_sjxs` 表）的增删改查功能。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。

> **v2 变更说明**: 异网业务数据已从扁平字段重构为三层嵌套结构（商机 → 运营商 → 业务明细）。
> 旧字段 `other_operator`、`other_handling_path`、`other_business_price`、`other_contract_expire_date` 已废弃并从数据库中删除，
> 统一使用 `operators` 数组传参。`current_other_business` 现为后端自动生成的 JSON 映射，前端无需传递。
>
> **v3 变更说明**: 响应中新增 `user_info` 字段，自动附带创建者的用户信息和部门信息（跨库查询 `sys_user` + `sys_dept`），前端无需额外请求。
>
> **v4 变更说明**: 创建商机时后端自动发起审核流程，响应中新增 `flow_instance_id`（流程实例ID）和 `flow_status`（流程状态）字段。前端无需手动调用 `POST /workflow/start`。
>
> **v5 变更说明**: `group_code` 与 `group_name` 已拆分为两个独立字段。`group_code` 仅保存纯编码或 `陌拜`，`group_name` 独立保存集团名称。

### 11.1 获取商机列表
- **URL**: `/jk_sjxs/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 获取当前登录用户提交的商机记录列表，按 ID 倒序排列。返回数据包含嵌套的运营商和业务明细。
- **参数**:
  - `skip`: 跳过记录数 (默认 0)
  - `limit`: 限制返回数 (默认 100)
- **响应**: `List[JkSjxs]`

### 11.2 获取商机详情
- **URL**: `/jk_sjxs/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 获取单条商机记录的详细信息，包含完整的运营商和业务明细。仅能获取属于自己的记录。
- **错误码**:
  - `404`: `jk_sjxs not found`（记录不存在或不属于当前用户）
- **响应示例**:
```json
{
  "id": 100,
  "user_id": 36,
  "work_order_no": "WO-20260527-001",
  "group_type": "政企",
  "group_code": "JT-202603",
  "group_name": "遂宁市某科技有限公司",
  "contact_name": "张三",
  "contact_position": "信息部经理",
  "contact_phone": "13800000000",
  "location": "遂宁市船山区",
  "current_other_business": "{\"telecom\":1,\"unicom\":2}",
  "user_info": {
    "user_id": 36,
    "user_name": "13800000000",
    "nick_name": "用户",
    "real_name": "吴莹",
    "phonenumber": "13800000000",
    "avatar": null,
    "sex": "0",
    "email": "",
    "department": null,
    "dept_id": 166,
    "dept_name": "商客中心",
    "dept_full_name": "遂宁分公司 / 市公司 / 商客中心"
  },
  "operators": [
    {
      "id": 1,
      "sjxs_id": 100,
      "operator_type": "telecom",
      "operator_name": null,
      "businesses": [
        { "id": 1, "operator_id": 1, "business_type": "zhuanxian", "path": "10000号拨打", "price": 20.00, "expire": "2026-12-31" },
        { "id": 2, "operator_id": 1, "business_type": "gongyouyun", "path": "营业厅", "price": 100.00, "expire": "2027-06-01" }
      ]
    },
    {
      "id": 2,
      "sjxs_id": 100,
      "operator_type": "unicom",
      "operator_name": null,
      "businesses": [
        { "id": 3, "operator_id": 2, "business_type": "zhuanxian", "path": "10010号拨打", "price": 30.00, "expire": "2026-08-15" }
      ]
    }
  ]
}
```
- **响应**: `JkSjxs`

### 11.3 新增商机记录
- **URL**: `/jk_sjxs/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 创建一条新的商机记录。`user_id` 字段由后端根据 Token 自动填充，前端无需传递。
  > **v4 变更说明**: 创建成功后，后端会**自动发起审核流程**（无需前端额外调用 `POST /workflow/start`）。
  > 响应中新增 `flow_instance_id` 和 `flow_status` 字段，前端可据此展示审核状态。
  > 自动触发条件：`wf_biz_binding` 表中存在 `biz_type='jk_sjxs'` 且 `is_active=true` 的绑定记录。
  > 若未配置绑定，商机仍正常创建，仅 `flow_instance_id` 和 `flow_status` 为 null。
  > **临时闭环说明**: 若请求体显式传入 `is_closed_loop=true`，后端将跳过自动审核流程，直接保存为已闭环；此时 `flow_instance_id=null`，`flow_status="approved"`。
- **请求体**: `JkSjxsCreate`
- **字段说明**:
  - `group_code`: 可选，集团编码；若为陌客拜访可传 `陌拜`
  - `group_name`: 可选，集团名称
  - `work_order_no`: 由后端自动生成；创建时即使传入也会被忽略
  - `operators`: 异网运营商及业务明细数组
- **明文请求体示例**:
```json
{
  "group_type": "政企",
  "specific_industry": "制造业",
  "specific_scene": "园区专线",
  "group_code": "JT-202603",
  "group_name": "遂宁市某科技有限公司",
  "group_member_count": 350,
  "current_business_requirements": "专线升级与组网需求",
  "customer_pain_points": "网络稳定性不足",
  "potential_opportunity": "升级专线+组网",
  "potential_opportunity_amount": 50000.00,
  "contact_name": "李四",
  "contact_position": "信息部经理",
  "contact_phone": "13800000000",
  "location": "遂宁市船山区",
  "is_closed_loop": true,
  "operators": [
    {
      "operator_type": "telecom",
      "businesses": [
        { "business_type": "zhuanxian", "path": "10000号拨打", "price": 20.00, "expire": "2026-12-31" },
        { "business_type": "gongyouyun", "path": "营业厅办理", "price": 100.00, "expire": "2027-06-01" }
      ]
    },
    {
      "operator_type": "unicom",
      "businesses": [
        { "business_type": "zhuanxian", "path": "10010号拨打", "price": 30.00, "expire": "2026-08-15" }
      ]
    }
  ]
}
```
- **错误码**:
  - `400`: `jk_sjxs create failed`
- **响应示例**（注意 `flow_instance_id` 和 `flow_status` 字段）:
```json
{
  "id": 123,
  "user_id": 36,
  "work_order_no": "WO-20260527-001",
  "group_type": "政企",
  "contact_name": "李四",
  "flow_instance_id": null,
  "flow_status": "approved",
  "is_closed_loop": true,
  "user_info": { "user_id": 36, "nick_name": "用户", "real_name": "吴莹" },
  "operators": [ "..." ]
}
```
- **响应**: `JkSjxs`

### 11.4 修改商机记录
- **URL**: `/jk_sjxs/{row_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 修改现有的商机记录（仅更新传入的字段）。`operators` 为可选字段，传入时会整体替换运营商和业务数据。仅能修改属于自己的记录。
- **请求体**: `JkSjxsUpdate`
- **补充说明**:
  - 支持单独更新 `group_code` 或 `group_name`
  - `work_order_no` 不允许前端修改；若传入会被后端忽略
  - 未传入的字段保持原值不变
- **错误码**:
  - `404`: `jk_sjxs not found`（记录不存在或不属于当前用户）
  - `400`: `jk_sjxs update failed`
- **响应**: `JkSjxs`

### 11.5 删除商机记录
- **URL**: `/jk_sjxs/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 删除指定的商机记录及其关联的运营商和业务数据（级联删除）。仅能删除属于自己的记录。
- **响应**: `{"deleted": true, "id": row_id}`

### 11.6 枚举值速查表

#### operator_type（运营商类型）
| 中文 | 英文值 | 说明 |
| :--- | :--- | :--- |
| 电信 | `telecom` | |
| 联通 | `unicom` | |
| 广电 | `guangdian` | |
| 其他运营商 | `other` | 需额外传 `operator_name` 字段 |

#### business_type（业务类型）
| 中文 | 英文值 |
| :--- | :--- |
| 专线 | `zhuanxian` |
| 公有云 | `gongyouyun` |
| 物联网 | `wulianwang` |
| IDC | `idc` |
| FTTO | `ftto` |
| 千里眼 | `qianliyan` |
| 短彩类 | `duancai` |

### 11.7 数据模型

#### JkSjxs（商机主表）
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID (自增) |
| `user_id` | `int` | 用户 ID (后端自动处理) |
| `work_order_no` | `string` | 关联工单编号 |
| `group_type` | `string` | 集团类型 |
| `specific_industry` | `string` | 具体行业 |
| `specific_scene` | `string` | 所属具体场景 |
| `group_code` | `string` | 集团编码 |
| `belong_type` | `string` | 所属类型 |
| `product_type_number` | `string` | 产品类型/产品号 |
| `group_member_count` | `int` | 集团成员数量 |
| `current_business_requirements` | `string` | 当前业务需求 |
| `current_other_business` | `string` | 后端自动生成的运营商ID映射JSON，前端无需传递 |
| `operators` | `List[JkSjxsOperator]` | 运营商列表（见下方子模型） |
| `user_info` | `UserInfo` | 创建者用户信息（后端自动附带，前端无需传递） |
| `customer_pain_points` | `string` | 当前客户痛点 |
| `potential_opportunity` | `string` | 潜在商机 |
| `potential_opportunity_amount`| `float` | 潜在商机金额 |
| `contact_name` | `string` | 关键人姓名 |
| `contact_position` | `string` | 关键人职位 |
| `contact_phone` | `string` | 关键人联系电话 |
| `location` | `string` | 提交地点 |
| `is_closed_loop` | `boolean` | 是否已闭环，`false` 表示未闭环，`true` 表示已闭环 |
| `flow_instance_id` | `int` | 流程实例ID（关联 `wf_instance.id`），未提交审核时为 null |
| `flow_status` | `string` | 流程状态：`draft`=未提交 / `pending`=审核中 / `approved`=已通过 / `rejected`=已驳回 |
| `create_time` | `datetime` | 创建时间 |
| `update_time` | `datetime` | 更新时间 |

#### UserInfo（用户信息）
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `user_id` | `int` | 用户 ID |
| `user_name` | `string` | 用户名（通常是手机号） |
| `nick_name` | `string` | 昵称 |
| `real_name` | `string` | 真实姓名 |
| `phonenumber` | `string` | 手机号 |
| `avatar` | `string` | 头像 URL |
| `sex` | `string` | 性别（`0` 男 `1` 女） |
| `email` | `string` | 邮箱 |
| `department` | `string` | 用户表中的部门字段 |
| `dept_id` | `int` | 部门 ID |
| `dept_name` | `string` | 部门名称（如"商客中心"） |
| `dept_full_name` | `string` | 部门全路径（如"遂宁分公司 / 市公司 / 商客中心"） |
| `work_type` | `string` | 用工类型（`0` 自有人员 `1` 三方人员） |

#### JkSjxsOperator（运营商子表）
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID（更新时传入表示修改已有记录） |
| `operator_type` | `string` | 运营商类型，枚举值见 11.6 |
| `operator_name` | `string` | 运营商名称（仅 `operator_type="other"` 时必填） |
| `businesses` | `List[JkSjxsBusiness]` | 业务明细列表（见下方子模型） |

#### JkSjxsBusiness（业务明细子表）
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID（更新时传入表示修改已有记录） |
| `business_type` | `string` | 业务类型，枚举值见 11.6 |
| `path` | `string` | 办理路径 |
| `price` | `float` | 资费价格 |
| `expire` | `string` | 合约到期时间，格式如 `2026-12-31` |

---

---

## 11.B 集客专线纳管模块 (JkZxng)

提供集客专线纳管（`jk_zxng` 表）的增删改查功能。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。

### 11.B.1 获取专线纳管记录列表
- **URL**: `/jk_zxng/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 分页获取 `jk_zxng` 记录。
- **查询参数**:
  - `keyword` (可选): 关键词，匹配区县、客户经理、开户人员姓名、集团代码/名称、专线号码、资费名称
  - `district` (可选): 区县筛选
  - `customer_manager` (可选): 客户经理筛选
  - `group_code` (可选): 集团代码筛选
  - `group_name` (可选): 集团名称筛选
  - `line_type` (可选): 专线分类筛选
  - `line_open_year` (可选): 专线开户年份（精确匹配）
  - `line_open_month` (可选): 专线开户月份（精确匹配）
  - `page_num` (可选): 页码，默认 1
  - `page_size` (可选): 每页条数，默认 20，最大 100
- **响应示例**:
```json
{
  "rows": [
    {
      "id": 1,
      "district": "船山区",
      "customer_manager": "张三",
      "account_person_name": "李四",
      "account_person_contact": "13800000000",
      "group_code": "G001",
      "group_name": "遂宁市某科技有限公司",
      "line_number": "ZX-001",
      "line_type": "云专线",
      "tariff_name": "标准资费",
      "is_annual_package": "是",
      "line_open_year": 2025,
      "line_open_month": 6,
      "tariff_amount": 12000.00,
      "is_renewal": "否",
      "situation_description": "正常运营"
    }
  ],
  "total": 100,
  "page_num": 1,
  "page_size": 20
}
```

### 11.B.2 获取专线能记录详情
- **URL**: `/jk_zxng/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密
- **错误码**:
  - `404`: `jk_zxng not found`（记录不存在）

### 11.B.3 新增专线能记录
- **URL**: `/jk_zxng/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（请求体需包装为 `{"payload": "..."}`）
- **描述**: 创建一条新的专线能记录。
- **请求体**: `JkZxngCreate`，字段见下方数据模型
- **响应**: 返回创建成功的完整记录

### 11.B.4 修改专线能记录
- **URL**: `/jk_zxng/{row_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密
- **描述**: 更新指定专线能记录。仅更新请求体中传入的字段（局部更新）。
- **请求体**: `JkZxngUpdate`，字段见下方数据模型
- **响应**: 返回更新后的完整记录
- **错误码**:
  - `404`: `jk_zxng not found`（记录不存在）

### 11.B.5 删除专线能记录
- **URL**: `/jk_zxng/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密
- **描述**: 删除指定专线能记录。
- **响应**:
```json
{"message": "删除成功"}
```
- **错误码**:
  - `404`: `jk_zxng not found`（记录不存在）

### 11.B.6 数据模型 (JkZxng)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID（只读） |
| `district` | `string` | 区县 |
| `customer_manager` | `string` | 客户经理 |
| `account_person_name` | `string` | 开户人员姓名 |
| `account_person_contact` | `string` | 开户人员联系方式 |
| `group_code` | `string` | 集团代码 |
| `group_name` | `string` | 集团名称 |
| `line_number` | `string` | 专线号码 |
| `line_type` | `string` | 专线分类 |
| `tariff_name` | `string` | 资费名称 |
| `is_annual_package` | `string` | 是否年套餐（是/否） |
| `line_open_year` | `int` | 专线开户（年） |
| `line_open_month` | `int` | 专线开户（月） |
| `tariff_amount` | `decimal` | 资费金额 |
| `is_renewal` | `string` | 是否续签（是/否） |
| `situation_description` | `string` | 情况说明 |

---

## 12. 办公终端维护 (yw_bgwh / BGWH)

提供办公终端维护（`yw_bgwh` 表）的增删改查，以及故障图片/视频的上传与访问能力。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。

### 12.0 静态资源访问（图片/视频）
- **说明**：静态资源无需 Token，可直接通过文件 URL 访问。
- **图片访问**：`GET /data/bgwh/imgs/{filename}`
- **视频访问**：`GET /data/bgwh/video/{filename}`
- **示例**:
  - `https://www.example.com/api/data/bgwh/imgs/xxx.jpg`
  - `https://www.example.com/api/data/bgwh/video/xxx.mp4`

### 12.1 获取维护记录列表
- **URL**: `/bgwh/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 获取当前登录用户提交的维护记录列表，按 ID 倒序排列。
- **参数**:
  - `skip`: 跳过记录数 (默认 0)
  - `limit`: 限制返回数 (默认 100)
- **响应**: `List[YwBgwh]`

### 12.2 获取维护记录详情
- **URL**: `/bgwh/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 获取单条维护记录详情。仅能获取属于自己的记录。
- **错误码**:
  - `404`: `bgwh not found`
- **响应**: `YwBgwh`

### 12.3 新增维护记录
- **URL**: `/bgwh/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 新增一条办公终端维护记录。`user_id` 由后端根据当前登录用户自动填充。
- **明文请求体（加密前示例）**:
```json
{
  "name": "张三",
  "report_date": "2026-03-16",
  "city_or_county": "沈阳市/和平区",
  "office_location": "XX大厦 8F",
  "terminal_type": "台式机",
  "terminal_system": "Windows 11",
  "asset_number": "ZC-2026-0001",
  "contact_phone": "13800000000",
  "fault_desc": "无法开机",
  "detail_desc": "按电源键无反应，风扇不转。",
  "fault_images": ["/data/bgwh/imgs/xxx.jpg"],
  "fault_videos": ["/data/bgwh/video/xxx.mp4"]
}
```
- **错误码**:
  - `400`: `bgwh create failed: ...`
- **响应**: `YwBgwh`

### 12.4 修改维护记录
- **URL**: `/bgwh/{row_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 修改现有维护记录（仅更新传入字段）。仅能修改属于自己的记录。
- **错误码**:
  - `404`: `bgwh not found`
  - `400`: `bgwh update failed: ...`
- **响应**: `YwBgwh`

### 12.5 删除维护记录
- **URL**: `/bgwh/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 删除指定维护记录。仅能删除属于自己的记录。
- **响应**:
```json
{ "message": "bgwh deleted successfully" }
```

### 12.6 上传故障图片
- **URL**: `/bgwh/upload/image`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 图片文件 (image/*)
- **加密传输**:
  - **请求**：不加密（`multipart/form-data` 不走 payload 解密）
  - **响应**：参与全局 AES 加密（若启用则返回 `payload`）
- **响应**:
```json
{ "url": "/data/bgwh/imgs/xxx.jpg" }
```

### 12.7 上传故障视频
- **URL**: `/bgwh/upload/video`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 视频文件 (video/*)
- **加密传输**:
  - **请求**：不加密（`multipart/form-data` 不走 payload 解密）
  - **响应**：参与全局 AES 加密（若启用则返回 `payload`）
- **响应**:
```json
{ "url": "/data/bgwh/video/xxx.mp4" }
```

### 12.8 数据模型 (YwBgwh)
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID (自增) |
| `user_id` | `int` | 提交人用户ID (后端自动处理) |
| `name` | `string` | 姓名 |
| `report_date` | `date` | 日期 (YYYY-MM-DD) |
| `city_or_county` | `string` | 市/区县 |
| `office_location` | `string` | 办公地点 |
| `terminal_type` | `string` | 终端类型 |
| `terminal_system` | `string` | 终端系统 |
| `asset_number` | `string` | 资产编号 |
| `contact_phone` | `string` | 联系电话 |
| `fault_desc` | `string` | 故障描述 |
| `detail_desc` | `string` | 详细描述 |
| `fault_images` | `string[]` | 故障图片 URL 列表 |
| `fault_videos` | `string[]` | 故障视频 URL 列表 |
| `created_at` | `datetime` | 创建时间 |
| `updated_at` | `datetime` | 更新时间 |

---

## 14. 工作流模块 (Workflow)

提供流程定义管理功能，支持创建、查询、更新、删除流程定义及其节点和审批人配置。该模块接口**强制要求鉴权**，使用独立数据库 `workflow_db`。

### 14.1 流程定义管理

#### 14.1.1 创建流程定义
- **URL**: `/workflow/definitions`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 创建流程定义，包含节点和审批人配置。节点通过 `nodes` 数组传递，审批人配置在节点对象的 `approvers` 字段中。
- **请求体**:
```json
{
  "name": "专线开通流程",
  "biz_type": "zhuanxian",
  "biz_module": "jk_sjxs",
  "description": "专线业务开通审批流程",
  "nodes": [
    {
      "name": "提交申请",
      "node_type": "start",
      "sort_order": 0
    },
    {
      "name": "部门经理审批",
      "node_type": "approve",
      "approval_mode": "OR",
      "sort_order": 1,
      "approvers": [
        {"approver_type": "fixed_user", "ref_id": 3},
        {"approver_type": "dept_leader"}
      ]
    },
    {
      "name": "通知申请人",
      "node_type": "cc",
      "sort_order": 2
    },
    {
      "name": "流程结束",
      "node_type": "end",
      "sort_order": 3
    }
  ]
}
```
- **响应**: `FlowDefinition`

#### 14.1.2 查询流程定义列表
- **URL**: `/workflow/definitions`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>`
- **参数**:
  - `biz_type`: 业务类型（可选）
  - `is_active`: 是否启用（可选）
  - `skip`: 跳过条数，默认 `0`
  - `limit`: 返回条数，默认 `100`
- **响应**: `List[FlowDefinition]`

#### 14.1.3 获取流程定义详情
- **URL**: `/workflow/definitions/{flow_id}`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 获取流程定义详情，包含节点和审批人配置。
- **错误码**:
  - `404`: `Flow definition not found`
- **响应**: `FlowDefinition`（含 `nodes` 和节点内的 `approvers`）

#### 14.1.4 更新流程定义
- **URL**: `/workflow/definitions/{flow_id}`
- **Method**: `PUT`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `FlowDefinitionUpdate`
- **错误码**:
  - `404`: `Flow definition not found`
- **响应**: `FlowDefinition`

#### 14.1.5 删除流程定义
- **URL**: `/workflow/definitions/{flow_id}`
- **Method**: `DELETE`
- **鉴权**: `Authorization: Bearer <token>`
- **错误码**:
  - `404`: `Flow definition not found`
- **响应**: `{"message": "Flow definition deleted successfully"}`

### 14.2 数据模型

#### FlowDefinition
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID |
| `name` | `string` | 流程名称 |
| `biz_type` | `string` | 业务类型标识 |
| `biz_module` | `string` | 业务模块名 |
| `version` | `int` | 版本号 |
| `is_active` | `bool` | 是否启用 |
| `description` | `string` | 流程描述 |
| `created_by` | `int` | 创建人ID |
| `nodes` | `List[FlowNode]` | 节点列表 |

#### FlowNode
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID |
| `flow_definition_id` | `int` | 流程定义ID |
| `name` | `string` | 节点名称 |
| `node_type` | `string` | 节点类型: start/approve/cc/end |
| `sort_order` | `int` | 节点排序 |
| `approval_mode` | `string` | 审批模式: OR/AND/SEQUENCE |
| `timeout_hours` | `int` | 超时小时数 |
| `reject_to_node_id` | `int` | 驳回跳转节点ID |
| `condition_expr` | `dict` | 条件表达式JSON |
| `approvers` | `List[FlowNodeApprover]` | 审批人配置 |

#### FlowNodeApprover
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID |
| `flow_node_id` | `int` | 节点ID |
| `approver_type` | `string` | 审批人类型: fixed_user/role/dept_leader/submitter_leader |
| `ref_id` | `int` | 关联ID（用户ID/角色ID） |

### 14.3 节点类型说明

| 节点类型 | 说明 | 特殊属性 |
|---------|------|---------|
| `start` | 开始节点 | 无审批人，仅作为流程入口 |
| `approve` | 审批节点 | 支持配置多个审批人，支持或签/会签/依次审批 |
| `cc` | 抄送节点 | 仅通知，无需审批 |
| `end` | 结束节点 | 无审批人，作为流程终点 |

### 14.4 审批人类型说明

| 审批人类型 | 说明 | ref_id |
|-----------|------|--------|
| `fixed_user` | 指定人员 | 用户ID |
| `role` | 角色 | 角色ID |
| `dept_leader` | 部门主管 | 无需填写 |
| `submitter_leader` | 提交人上级 | 无需填写 |

### 14.5 审批模式说明

| 审批模式 | 说明 |
|---------|------|
| `OR` | 或签：一人通过即可 |
| `AND` | 会签：所有人必须通过 |
| `SEQUENCE` | 依次审批：按顺序逐个审批 |

### 14.6 流程设计器前端功能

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

## 15. 工作流审核实例 (workflow_instance)

本模块提供工作流审核的完整功能，支持小程序端发起审核、执行审批、查询待办等操作。审核状态会自动同步到 `jk_workflow` 表。

### 业务类型标识对照表

| 业务模块 | biz_type | 说明 |
|----------|----------|------|
| 集客商机管理 | `jk_sjxs` | 商机提交、跟进、签约 |
| 集客工单管理 | `jk_workflow` | 工单流程管理 |
| 集客承接管理 | `jk_cjgl` | 承接记录管理 |

### 审核状态说明

| 状态 | 说明 |
|------|------|
| pending | 待审核 |
| approved | 已通过 |
| rejected | 已驳回 |

---

### 15.1 发起审核流程

`POST /workflow/start`

> **重要说明**：对于 `jk_sjxs`（集客商机）业务类型，审核流程会在 `POST /jk_sjxs/` 创建商机时**由后端自动发起**，前端**无需**再调用此接口。此接口主要用于：
> 1. 其他尚未接入自动触发的业务类型
> 2. 手动补发审核（如审核记录丢失时）
> 3. 管理后台手动操作

**请求参数**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| biz_type | string | 是 | 业务类型标识（如: jk_sjxs） |
| biz_id | int | 是 | 业务记录ID |
| title | string | 否 | 流程标题（如：工单号） |
| submitter_info | string | 否 | 提交人信息（姓名+电话） |
| reviewers | array | 否 | 审核人列表，格式: [{"reviewer": "张三", "level": 1}] |

**响应**
```json
{
  "id": 1,
  "flow_definition_id": 1,
  "biz_type": "jk_sjxs",
  "biz_id": 123,
  "title": "商机-20260531-001",
  "submitter_id": 100,
  "current_node_id": 2,
  "status": "pending",
  "created_at": "2026-05-31T10:00:00",
  "updated_at": "2026-05-31T10:00:00"
}
```

**错误码**
| 状态码 | 说明 |
|--------|------|
| 404 | 业务类型未绑定审核流程 |
| 400 | 流程定义中没有审批节点 / 已存在进行中的审核流程 |

**小程序调用示例**
```javascript
// 发起商机审核
wx.request({
  url: 'https://www.example.com/api/workflow/start',
  method: 'POST',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: {
    biz_type: 'jk_sjxs',
    biz_id: 123,
    title: '商机-张三-20260531',
    submitter_info: '张三 13800000000'
  },
  success(res) {
    if (res.statusCode === 200) {
      console.log('审核已发起，实例ID:', res.data.id)
      wx.showToast({ title: '已提交审核' })
    } else {
      wx.showToast({ title: res.data.detail || '提交失败', icon: 'error' })
    }
  }
})
```

---

### 15.2 获取流程实例详情

`GET /workflow/instance/{instance_id}`

**路径参数**
| 参数 | 类型 | 说明 |
|------|------|------|
| instance_id | int | 流程实例ID |

**响应**
```json
{
  "id": 1,
  "flow_definition_id": 1,
  "biz_type": "jk_sjxs",
  "biz_id": 123,
  "title": "商机-20260531-001",
  "submitter_id": 100,
  "current_node_id": 3,
  "status": "pending",
  "created_at": "2026-05-31T10:00:00",
  "updated_at": "2026-05-31T10:05:00",
  "records": [
    {
      "id": 1,
      "instance_id": 1,
      "node_id": 2,
      "approver_id": 200,
      "action": "approve",
      "comment": "同意",
      "created_at": "2026-05-31T10:05:00"
    }
  ]
}
```

**小程序调用示例**
```javascript
// 查询审核详情
wx.request({
  url: 'https://www.example.com/api/workflow/instance/1',
  method: 'GET',
  header: {
    'Authorization': 'Bearer ' + token
  },
  success(res) {
    if (res.statusCode === 200) {
      const data = res.data
      console.log('当前状态:', data.status)
      console.log('审核记录:', data.records)
    }
  }
})
```

---

### 15.3 获取流程实例列表

`GET /workflow/instances`

**查询参数**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| biz_type | string | 否 | 业务类型标识 |
| biz_id | int | 否 | 业务记录ID |
| status | string | 否 | 流程状态（pending/approved/rejected/cancelled） |

**响应**
返回流程实例列表（不含审核记录）。

**小程序调用示例**
```javascript
// 查询某个业务类型的所有审核实例
wx.request({
  url: 'https://www.example.com/api/workflow/instances?biz_type=jk_sjxs',
  method: 'GET',
  header: {
    'Authorization': 'Bearer ' + token
  },
  success(res) {
    if (res.statusCode === 200) {
      console.log('实例列表:', res.data)
    }
  }
})
```

---

### 15.4 执行审批操作

`POST /workflow/approve`

**请求参数**
| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| instance_id | int | 是 | 流程实例ID |
| action | string | 是 | 审批动作: approve=通过, reject=驳回 |
| comment | string | 否 | 审批意见 |

**响应**
```json
{
  "id": 2,
  "instance_id": 1,
  "node_id": 2,
  "approver_id": 200,
  "action": "approve",
  "comment": "同意",
  "created_at": "2026-05-31T10:05:00"
}
```

**错误码**
| 状态码 | 说明 |
|--------|------|
| 404 | 流程实例不存在 |
| 400 | 流程实例已结束 |
| 403 | 您不是当前节点的审批人 |

**小程序调用示例**
```javascript
// 审批通过
wx.request({
  url: 'https://www.example.com/api/workflow/approve',
  method: 'POST',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: {
    instance_id: 1,
    action: 'approve',
    comment: '同意，请继续审核'
  },
  success(res) {
    if (res.statusCode === 200) {
      wx.showToast({ title: '审批成功' })
    } else {
      wx.showToast({ title: res.data.detail || '审批失败', icon: 'error' })
    }
  }
})

// 审批驳回
wx.request({
  url: 'https://www.example.com/api/workflow/approve',
  method: 'POST',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: {
    instance_id: 1,
    action: 'reject',
    comment: '信息不完整，请补充后重新提交'
  },
  success(res) {
    if (res.statusCode === 200) {
      wx.showToast({ title: '已驳回' })
    }
  }
})
```

---

### 15.5 获取待审批列表

`GET /workflow/pending`

**响应**
返回当前用户需要审批的流程实例列表（status=pending 且当前节点的审批人包含当前用户）。

**小程序调用示例**
```javascript
// 查询待审批列表
wx.request({
  url: 'https://www.example.com/api/workflow/pending',
  method: 'GET',
  header: {
    'Authorization': 'Bearer ' + token
  },
  success(res) {
    if (res.statusCode === 200) {
      const pendingList = res.data
      console.log('待审批数量:', pendingList.length)
      // 可用于显示红点或角标
    }
  }
})
```

---

### 15.6 获取业务绑定的流程定义

`GET /workflow/binding/{biz_type}`

**路径参数**
| 参数 | 类型 | 说明 |
|------|------|------|
| biz_type | string | 业务类型标识 |

**响应**
```json
{
  "binding": {
    "id": 1,
    "biz_type": "jk_sjxs",
    "flow_definition_id": 1,
    "is_active": true,
    "description": "商机审核流程"
  },
  "flow_definition": {
    "id": 1,
    "name": "商机审核流程",
    "biz_type": "jk_sjxs",
    "biz_module": null,
    "version": 1,
    "status": "active"
  },
  "nodes": [
    {
      "id": 1,
      "flow_definition_id": 1,
      "node_key": "start",
      "node_name": "开始",
      "node_type": "start",
      "sort_order": 0
    },
    {
      "id": 2,
      "flow_definition_id": 1,
      "node_key": "approve_1",
      "node_name": "部门审核",
      "node_type": "approve",
      "approval_mode": "OR",
      "sort_order": 1
    }
  ]
}
```

**错误码**
| 状态码 | 说明 |
|--------|------|
| 404 | 业务类型未绑定审核流程 |

**小程序调用示例**
```javascript
// 查询某个业务绑定的审核流程
wx.request({
  url: 'https://www.example.com/api/workflow/binding/jk_sjxs',
  method: 'GET',
  header: {
    'Authorization': 'Bearer ' + token
  },
  success(res) {
    if (res.statusCode === 200) {
      const { binding, flow_definition, nodes } = res.data
      console.log('流程名称:', flow_definition.name)
      console.log('审核节点:', nodes.filter(n => n.node_type === 'approve'))
    }
  }
})
```

---

### 典型业务流程示例

#### 1. 用户提交商机（自动发起审核）

> **注意**：`jk_sjxs` 业务已接入自动触发审核，前端只需调用 `POST /jk_sjxs/`，后端自动完成审核流程创建。

```javascript
async function submitOpportunity(formData) {
  try {
    const res = await wx.request({
      url: 'https://www.example.com/api/jk_sjxs/',
      method: 'POST',
      header: {
        'Authorization': 'Bearer ' + wx.getStorageSync('token'),
        'Content-Type': 'application/json'
      },
      data: formData
    })

    if (res.statusCode === 200) {
      const data = res.data
      // 后端已自动发起审核，根据 flow_status 显示不同提示
      if (data.flow_status === 'pending') {
        wx.showToast({ title: '已提交，审核中', icon: 'success' })
      } else if (data.flow_status === 'approved') {
        wx.showToast({ title: '已通过', icon: 'success' })
      } else if (data.flow_status === 'rejected') {
        wx.showToast({ title: '已驳回，请修改', icon: 'none' })
      } else {
        wx.showToast({ title: '提交成功', icon: 'success' })
      }
      return data
    } else {
      throw new Error(res.data.detail)
    }
  } catch (err) {
    wx.showToast({ title: err.message || '提交失败', icon: 'error' })
    throw err
  }
}
```

#### 2. 审核人处理审批

```javascript
async function handleApproval(instanceId, action, comment) {
  try {
    const res = await wx.request({
      url: 'https://www.example.com/api/workflow/approve',
      method: 'POST',
      header: {
        'Authorization': 'Bearer ' + wx.getStorageSync('token'),
        'Content-Type': 'application/json'
      },
      data: {
        instance_id: instanceId,
        action: action, // 'approve' 或 'reject'
        comment: comment
      }
    })
    
    if (res.statusCode === 200) {
      wx.showToast({ title: action === 'approve' ? '已通过' : '已驳回' })
      return res.data
    } else {
      throw new Error(res.data.detail)
    }
  } catch (err) {
    wx.showToast({ title: err.message || '操作失败', icon: 'error' })
    throw err
  }
}
```

#### 3. 查询并显示待审批数量

```javascript
async function getPendingCount() {
  try {
    const res = await wx.request({
      url: 'https://www.example.com/api/workflow/pending',
      method: 'GET',
      header: {
        'Authorization': 'Bearer ' + wx.getStorageSync('token')
      }
    })
    
    if (res.statusCode === 200) {
      return res.data.length
    }
    return 0
  } catch (err) {
    console.error('获取待审批数量失败:', err)
    return 0
  }
}

// 在页面中使用
Page({
  data: {
    pendingCount: 0
  },
  onLoad() {
    this.loadPendingCount()
  },
  async loadPendingCount() {
    const count = await getPendingCount()
    this.setData({ pendingCount: count })
  }
})
```

---

### 注意事项

1. **认证要求**：所有接口都需要携带有效的 `Authorization: Bearer <token>` 头
2. **加密传输**：如果启用了 AES 加密，请求体和响应体会被加密为 `{"payload": "..."}` 格式
3. **幂等性**：同一业务记录不能重复发起审核（返回 400 错误）
4. **权限控制**：只有当前节点的审批人才能执行审批操作
5. **自动同步**：审核状态会自动同步到 `jk_workflow` 表，可在 DASH 控制台查看
6. **错误处理**：建议统一处理 401（跳转登录）和 403（权限不足）错误
7. **自动触发**：`jk_sjxs` 业务类型已接入自动触发审核，创建商机时后端自动发起流程，前端无需调用 `POST /workflow/start`

---

## 16. 工作流业务回调机制

### 16.1 当前硬编码实现

当前 `workflow_instance.py` 中的业务回调逻辑是硬编码的，仅支持 `jk_sjxs` 业务类型：

#### 16.1.1 自动触发审核（jk_sjxs.py）

商机创建接口 `POST /jk_sjxs/` 中，在创建记录成功后自动调用 `_auto_start_workflow` 函数发起审核：

```python
# jk_sjxs.py - create_jk_sjxs 接口
def create_jk_sjxs(...):
    row = create_jk_sjxs_item(db, ...)  # 步骤1: 创建商机

    # 步骤2: 自动发起审核（后端自动完成，无需前端调用）
    flow_instance_id = _auto_start_workflow(
        biz_db=db,
        biz_type="jk_sjxs",
        biz_id=row.id,
        user_id=int(current_user.id),
        title=f"商机#{row.id}",
        submitter_info=f"用户ID:{current_user.id}",
    )

    # 步骤3: 更新商机记录的流程状态
    if flow_instance_id:
        row.flow_instance_id = flow_instance_id
        row.flow_status = "pending"
        row.is_closed_loop = False
        db.commit()
        db.refresh(row)
```

`_auto_start_workflow` 函数逻辑：
1. 查询 `wf_biz_binding` 获取业务绑定的流程定义
2. 查询流程定义下的所有审批节点
3. 检查是否已存在进行中的审核实例（防重复）
4. 创建 `wf_instance` 流程实例
5. 同步创建 `jk_workflow` 工单记录（DASH 控制台可见）
6. 返回 `flow_instance_id`

```python
def _auto_start_workflow(biz_db, biz_type, biz_id, user_id, title, submitter_info):
    wf_db = next(get_workflow_db())
    try:
        # 1. 查找业务绑定
        binding = wf_db.query(WfBizBinding).filter(
            WfBizBinding.biz_type == biz_type,
            WfBizBinding.is_active == True,
        ).first()
        if not binding:
            return  # 未配置绑定，跳过

        # 2. 获取流程定义和审批节点
        flow_def = wf_db.query(WfFlowDefinition).filter(...)
        approve_nodes = wf_db.query(WfFlowNode).filter(...).all()

        # 3. 检查是否已存在进行中的审核
        existing = wf_db.query(WfInstance).filter(..., status="pending").first()
        if existing:
            return  # 防重复

        # 4. 创建流程实例
        instance = WfInstance(...)
        wf_db.add(instance)
        wf_db.flush()

        # 5. 同步 jk_workflow 表（DASH 控制台可见）
        jk_workflow = JkWorkflow(...)
        biz_db.add(jk_workflow)
        biz_db.commit()

        # 6. 提交流程实例
        wf_db.commit()
        return instance.id
    finally:
        wf_db.close()
```

#### 16.1.2 审核回调同步（workflow_instance.py）

**发起审核时 (start_instance)**
```python
# 同步更新 jk_sjxs 表 - 设置流程状态为待审核，但不闭环
if req.biz_type == "jk_sjxs":
    try:
        sjxs = biz_db.query(JkSjxs).filter(JkSjxs.id == req.biz_id).first()
        if sjxs:
            sjxs.flow_instance_id = instance.id
            sjxs.flow_status = "pending"
            sjxs.is_closed_loop = False
            biz_db.commit()
    except Exception as e:
        print(f"同步 jk_sjxs 失败: {e}")
        biz_db.rollback()
```

**审核驳回时 (approve_instance)**
```python
# 同步更新 jk_sjxs - 驳回，不闭环
if instance.biz_type == "jk_sjxs":
    try:
        sjxs = biz_db.query(JkSjxs).filter(JkSjxs.id == instance.biz_id).first()
        if sjxs:
            sjxs.flow_status = "rejected"
            sjxs.is_closed_loop = False
            biz_db.commit()
    except Exception as e:
        print(f"同步 jk_sjxs 失败: {e}")
        biz_db.rollback()
```

**审核通过时 (approve_instance - 最后一个节点)**
```python
# 同步更新 jk_sjxs - 全部通过，闭环
if instance.biz_type == "jk_sjxs":
    try:
        sjxs = biz_db.query(JkSjxs).filter(JkSjxs.id == instance.biz_id).first()
        if sjxs:
            sjxs.flow_status = "approved"
            sjxs.is_closed_loop = True
            biz_db.commit()
    except Exception as e:
        print(f"同步 jk_sjxs 失败: {e}")
        biz_db.rollback()
```

### 16.2 通用方案：业务表统一字段约定

**设计思路**：要求所有需要审核的业务表都包含以下三个标准字段，通过模型注册表实现动态同步。

#### 16.2.1 业务表必须包含的标准字段

| 字段名 | 类型 | 说明 |
|--------|------|------|
| `flow_instance_id` | Integer | 流程实例ID，关联 `wf_instance.id` |
| `flow_status` | String(20) | 流程状态：draft/pending/approved/rejected |
| `is_closed_loop` | Boolean | 是否已闭环：true=已闭环，false=未闭环 |

#### 16.2.2 业务表建表 SQL 示例

```sql
-- 新业务表必须包含以下三个字段
ALTER TABLE your_biz_table ADD COLUMN flow_instance_id INT DEFAULT NULL COMMENT '流程实例ID';
ALTER TABLE your_biz_table ADD COLUMN flow_status VARCHAR(20) DEFAULT 'draft' COMMENT '流程状态';
ALTER TABLE your_biz_table ADD COLUMN is_closed_loop TINYINT(1) DEFAULT 0 COMMENT '是否已闭环';
```

#### 16.2.3 通用同步函数实现

在 `workflow_instance.py` 中添加通用同步函数：

```python
from ..models.jk_sjxs import JkSjxs
from ..models.yw_bgwh import YwBgwh  # 报备维护
# 新增业务模型在这里导入

# 业务类型与模型的映射表
BIZ_MODEL_MAP = {
    "jk_sjxs": JkSjxs,
    "yw_bgwh": YwBgwh,
    # 新增业务在这里注册
}


def sync_biz_table(biz_db, biz_type, biz_id, flow_instance_id, flow_status, is_closed_loop):
    """
    通用业务表同步函数
    
    Args:
        biz_db: 业务数据库会话
        biz_type: 业务类型标识
        biz_id: 业务记录ID
        flow_instance_id: 流程实例ID
        flow_status: 流程状态 (draft/pending/approved/rejected)
        is_closed_loop: 是否闭环 (True/False)
    
    Returns:
        bool: 同步是否成功
    """
    model = BIZ_MODEL_MAP.get(biz_type)
    if not model:
        print(f"业务类型 '{biz_type}' 未注册到 BIZ_MODEL_MAP，跳过同步")
        return False
    
    try:
        record = biz_db.query(model).filter(model.id == biz_id).first()
        if record:
            record.flow_instance_id = flow_instance_id
            record.flow_status = flow_status
            record.is_closed_loop = is_closed_loop
            biz_db.commit()
            return True
        else:
            print(f"业务记录不存在: {biz_type}#{biz_id}")
            return False
    except Exception as e:
        print(f"同步业务表失败: {biz_type}#{biz_id}, 错误: {e}")
        biz_db.rollback()
        return False
```

#### 16.2.4 重构后的调用方式

**发起审核时**
```python
# 通用业务表同步 - 设置流程状态为待审核，但不闭环
sync_biz_table(
    biz_db=biz_db,
    biz_type=req.biz_type,
    biz_id=req.biz_id,
    flow_instance_id=instance.id,
    flow_status="pending",
    is_closed_loop=False
)
```

**审核驳回时**
```python
# 通用业务表同步 - 驳回，不闭环
sync_biz_table(
    biz_db=biz_db,
    biz_type=instance.biz_type,
    biz_id=instance.biz_id,
    flow_instance_id=instance.id,
    flow_status="rejected",
    is_closed_loop=False
)
```

**审核通过时（最后一个节点）**
```python
# 通用业务表同步 - 全部通过，闭环
sync_biz_table(
    biz_db=biz_db,
    biz_type=instance.biz_type,
    biz_id=instance.biz_id,
    flow_instance_id=instance.id,
    flow_status="approved",
    is_closed_loop=True
)
```

### 16.3 新增业务接入步骤

当需要为新的业务类型接入审核流程时，按以下步骤操作：

#### 步骤1：业务表添加标准字段

```sql
ALTER TABLE new_biz_table ADD COLUMN flow_instance_id INT DEFAULT NULL COMMENT '流程实例ID';
ALTER TABLE new_biz_table ADD COLUMN flow_status VARCHAR(20) DEFAULT 'draft' COMMENT '流程状态';
ALTER TABLE new_biz_table ADD COLUMN is_closed_loop TINYINT(1) DEFAULT 0 COMMENT '是否已闭环';
```

#### 步骤2：更新 SQLAlchemy 模型

在 `app/models/new_biz.py` 中添加字段：

```python
class NewBiz(Base):
    __tablename__ = "new_biz_table"
    
    # ... 现有字段 ...
    
    flow_instance_id = Column(Integer, nullable=True, comment="流程实例ID")
    flow_status = Column(String(20), nullable=True, server_default="draft", comment="流程状态")
    is_closed_loop = Column(Boolean, nullable=False, server_default=text("0"), comment="是否已闭环")
```

#### 步骤3：注册到 BIZ_MODEL_MAP

在 `workflow_instance.py` 中：

```python
from ..models.new_biz import NewBiz

BIZ_MODEL_MAP = {
    "jk_sjxs": JkSjxs,
    "yw_bgwh": YwBgwh,
    "new_biz": NewBiz,  # 新增这行
}
```

#### 步骤4：在 DASH 控制台绑定流程

在 `workflow_db.wf_biz_binding` 表中插入绑定记录：

```sql
INSERT INTO wf_biz_binding (biz_type, flow_definition_id, is_active, description)
VALUES ('new_biz', 1, 1, '新业务审核流程');
```

### 16.4 状态对照表

| 场景 | is_closed_loop | flow_status | wf_instance.status |
|------|---------------|-------------|-------------------|
| 未提交审核 | false | draft | 无记录 |
| 已提交，待审批（自动触发） | false | pending | pending |
| 审核通过（最后一个节点） | **true** | approved | approved |
| 审核驳回 | false | rejected | rejected |
| 审核取消 | false | cancelled | cancelled |

### 16.5 注意事项

1. **字段命名约定**：所有业务表必须使用 `flow_instance_id`、`flow_status`、`is_closed_loop` 这三个字段名
2. **默认值**：`flow_status` 默认值为 `'draft'`，`is_closed_loop` 默认值为 `0`
3. **空值处理**：`flow_instance_id` 允许为空（未提交审核时）
4. **事务一致性**：业务表同步失败不影响工作流主表（wf_instance）的操作
5. **扩展性**：如需自定义回调逻辑（如发送通知、更新统计等），可在 `sync_biz_table` 函数中扩展

---

## 17. 触客蓄水信息登记模块 (sc_ckxs / 触客蓄水信息登记)

提供触客蓄水信息登记（`sc_ckxs` 表）的增删改查，以及 APP 图片和问查算比单的文件上传与静态访问能力。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。 

### 17.0 文件下载（双密钥鉴权）
- **说明**：文件不直接暴露为静态资源，必须通过鉴权 API 端点下载，防止未授权访问。
- **APP 图片下载**：`GET /sc_ckxs/files/app_imgs/{filename}`（需鉴权，仅支持图片）
- **问查算比单下载**：`GET /sc_ckxs/files/wcsb_imgs/{filename}`（需鉴权，支持图片和各类文档）
- **鉴权方式**：支持两种 token（双密钥验证，互不通用）：
  - **小程序 token**：`Authorization: Bearer <小程序token>` 或 `?token=<小程序token>`
  - **Dash 管理端 token**：`Authorization: Bearer <Dash token>` 或 `?token=<Dash token>`
- **架构说明**：
  - 文件下载端点注册在独立的 `files_router`（无全局认证依赖），绕过 `AuthGuardMiddleware`。
  - 端点内部通过 `verify_token_multi()` 先用 Functions_web 自己的密钥验证，失败再用 Dash 的密钥验证。
  - 两个系统各自签发/验证 token，密钥独立，互不干扰。
  - `<img>` 标签无法携带 `Authorization` header，通过 `?token=` query 参数传 token。
- **示例**:
  - Header 鉴权：`https://www.example.com/api/sc_ckxs/files/app_imgs/xxx.jpg`
  - Query 鉴权：`https://www.example.com/api/sc_ckxs/files/app_imgs/xxx.jpg?token=eyJhbGci...`
- **小程序端图片展示**：小程序端需通过 `wx.downloadFile` 携带 token 下载到本地临时路径后再用 `<image>` 组件展示。
- **Dash 前端图片展示**：Dash 前端 `<img>` 标签通过 `?token=` 传递 Dash 管理端 token，Functions_web 通过 `DASH_JWT_SECRET_KEY` 验证。

### 17.1 获取登记记录列表
- **URL**: `/sc_ckxs/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 分页查询宽带信息登记列表，按 ID 倒序排列。支持关键词搜索和精确过滤。
- **参数**:
  - `keyword`: 关键词（可选），模糊匹配工单号、关键人姓名、关键人手机号
  - `submitter_phone`: 提交人手机号（可选），精确等值过滤
  - `work_order_status`: 工单状态（可选），精确等值过滤
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`，最大 `100`
- **响应**: `ScCkxsPageResponse`
```json
{
  "rows": [...],
  "total": 100,
  "page_num": 1,
  "page_size": 20
}
```

### 17.2 获取登记记录详情
- **URL**: `/sc_ckxs/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 根据 ID 获取单条宽带信息登记记录。
- **错误码**:
  - `404`: `记录不存在`
- **响应**: `ScCkxs`

### 17.3 新增登记记录

- **URL**: `/sc_ckxs/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 创建一条新的宽带信息登记记录。提交后**立即返回**，不等待 OCR 识别。OCR 查重与审核由后台 `auto_audit` 定时任务异步处理（30 秒间隔）。

  **提交后响应**：
  ```json
  {
    "id": 21,
    "work_order_status": "待处理",
    "message": "提交成功，处理中"
  }
  ```

  **小程序端获取处理结果**：提交后通过轮询 `GET /sc_ckxs/?submitter_phone=xxx` 查看 `work_order_status` 变化：
  - `待处理` → 排队等待审核
  - `重复拒绝` → 号码重复，已拒绝（附错误提示："存在相同号码，已拒绝提交，请重新上传"）
  - `已蓄水` → 审核通过，OCR 结果已入库
  - `已拒绝` → 审核未通过（姓名与手机号均未命中），保留至提交人重新提交时删除
  - `待管理员审批` → 需人工介入

- **明文请求体（加密前示例）**:
```json
{
  "work_order_no": "CKXS-20260624001",
  "contact_phone": "13800000001",
  "contact_name": "张三",
  "contact_address": "成都市高新区天府大道XXX号",
  "unit_door_number": "1栋2单元301室",
  "number_attribution": "电信",
  "package_tier": "100M",
  "actual_consumption": 99.00,
  "broadband_member_count": 3,
  "next_appointment_time": "2026-07-01T10:00:00",
  "appointment_package_remark": "客户希望升级到200M",
  "app_imgs_path": "/sc_ckxs/files/app_imgs/1719234000_abc123.jpg",
  "inquiry_comparison_path": "/sc_ckxs/files/wcsb_imgs/1719234001_def456.pdf",
  "supplementary_info": "客户为老用户，需要重点关注",
  "new_customer_intent": "有意向升级套餐",
  "work_order_status": "待处理",
  "submitter_name": "李四",
  "submitter_phone": "13800000002"
}
```
- **错误码**:
  - `400`: `创建失败: ...`
- **响应**: `ScCkxs`

### 17.4 修改登记记录
- **URL**: `/sc_ckxs/{row_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 更新指定登记记录。仅更新请求体中传入的字段（部分字段更新）。
- **安全**: 仅允许记录提交人本人修改（`submitter_phone == current_user.phone`），他人修改返回 403。禁止写入外域 URL。
- **错误码**:
  - `403`: `无权修改他人记录`
  - `404`: `记录不存在`
  - `400`: `更新失败: ...`
- **响应**: `ScCkxs`

> **说明**：`reviewer_name` 为服务端维护字段，小程序端不可写入（不在 `ScCkxsUpdate` 入参中）；自动审核与管理台审核时由后端回填。

### 17.5 删除登记记录
- **URL**: `/sc_ckxs/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 删除指定登记记录。
- **安全**: 仅允许记录提交人本人删除（`submitter_phone == current_user.phone`），他人删除返回 403。
- **响应**:
```json
{ "message": "删除成功" }
```
- **错误码**:
  - `403`: `无权删除他人记录`
  - `404`: `记录不存在`

### 17.6 重新提交被拒绝工单（resubmit）
- **URL**: `/sc_ckxs/{row_id}/resubmit`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 工单被管理后台审批拒绝（`work_order_status = '已拒绝'`，含退回原因 `return_reason`）后，小程序端调用此接口重新开放工单。**同一数据库事务内**完成：
  1. 还原关联 WiFi 点位：`task_status → 任务进行中`、清空 `finished_at`，点位立即重新出现在待办工单
  2. 删除该拒绝工单（提交人需重新编辑后再次提交）
  事务提交后清理关联物理文件与 Dash WiFi 列表缓存。
- **安全**: 仅允许工单提交人本人操作（`submitter_phone == current_user.phone`），且工单状态必须为 `已拒绝`/`已驳回`
- **响应**:
```json
{
  "code": 200,
  "message": "工单已重新开放",
  "data": {
    "wifi_data_id": 23282,
    "task_status": "任务进行中",
    "deleted_record_id": 123
  }
}
```
- **错误码**:
  - `400`: `该工单不是退回状态`
  - `403`: `无权操作该工单`
  - `404`: `记录不存在`

### 17.7 上传 APP 图片
- **URL**: `/sc_ckxs/upload/app_imgs`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 图片文件（允许 `image/jpeg`、`image/png`、`image/gif`、`image/webp`、`image/bmp`），最大 5MB
- **加密传输**:
  - **请求**：不加密（`multipart/form-data` 不走 payload 解密）
  - **响应**：参与全局 AES 加密（若启用则返回 `payload`）
- **文件存储**: `xcx_data/sc/ckxs/app_imgs/`
- **描述**: 上传 APP 图片。文件通过鉴权端点 `/sc_ckxs/files/app_imgs/` 下载。
- **安全**: MIME 白名单校验 + 文件大小限制（5MB）。
- **错误码**:
  - `400`: `APP图片仅支持图片格式（jpg/png/gif/webp/bmp）`
  - `400`: `图片文件不能超过 5MB，当前大小为 X.XMB`
- **响应**:
```json
{ "url": "/sc_ckxs/files/app_imgs/1719234000_abc123.jpg" }
```

### 17.8 上传问查算比单
- **URL**: `/sc_ckxs/upload/inquiry_comparison`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 文件（图片：jpg/jpeg/png/webp；文档：pdf/doc/docx/xls/xlsx/ppt/pptx/txt/csv/odt/ods），最大 20MB
- **加密传输**:
  - **请求**：不加密（`multipart/form-data` 不走 payload 解密）
  - **响应**：参与全局 AES 加密（若启用则返回 `payload`）
- **文件存储**: `xcx_data/sc/ckxs/wcsb_imgs/`
- **描述**: 上传问查算比单。支持图片（jpg/jpeg/png/webp）和各类文档格式，文件通过鉴权端点 `/sc_ckxs/files/wcsb_imgs/` 下载；下载时按扩展名返回正确 Content-Type（图片为 image/*，可被小程序 `<image>` 直接预览）。
- **错误码**:
  - `400`: `问查算比单仅支持图片(jpg/jpeg/png/webp)和文档(pdf/doc/docx/xls/xlsx/ppt/pptx/txt/csv/odt/ods)格式`
  - `400`: `问查算比单文件不能超过 20MB，当前大小为 X.XMB`
- **响应**:
```json
{ "url": "/sc_ckxs/files/wcsb_imgs/1719234001_def456.pdf" }
```

### 17.9 一键自动审核

- **URL**: `/sc_ckxs/auto-audit`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **参数**:
  - `pass_score`: 审核通过分数线（默认 `80`，范围 0-100）
- **描述**: 每次调用仅处理一条 `work_order_status = '待处理'` 的登记记录（按 ID 升序取第一条），对该记录中 `app_imgs_path` 指向的图片文件运行 OCR（PaddleOCR v5）审核。

  **后台定时执行**：系统以 30 秒间隔自动循环调用此逻辑（无需手动触发），每条提交记录在 30 秒内完成处理。

  **异步审核流程**：

  ```
  1. OCR 识别图像 → 提取号码（current_login_number、mobile_numbers、broadband_accounts）
  2. 查重（sc_ckxs_ocrcheck 表）
     ├─ 命中 → work_order_status = '重复拒绝'
     │         errors = ["存在相同号码，已拒绝提交，请重新上传"]
     │         不入 sc_ckxs_ocrdata / sc_ckxs_ocrcheck
     └─ 未命中 ↓
  3. OCR 审核评分（evaluate_phone_bill）
     ├─ 通过 → 保存到 sc_ckxs_ocrdata + sc_ckxs_ocrcheck
     │         work_order_status = '已蓄水'
     └─ 未通过 → 仅更新 work_order_status（'已拒绝'/'待管理员审批'）
                 不保存 OCR 结果
  ```

  **审核人员回写**：自动审核无论判定为 `已蓄水` / `已拒绝` / `重复拒绝` / `待管理员审批`，都会把 `reviewer_name` 写为 `系统审核`；后续在管理台人工审核时会改写为当前登录管理员姓名。

  **已拒绝工单的生命周期**：`已拒绝` 记录**不会自动删除**，会一直保留并回写 `return_reason`（拒绝原因），供提交人在小程序端查看后修正重提。删除时机由提交人的重新提交动作决定，不按时间 TTL 清理：

  **审核结果判断规则**（口径已于 2026-09-23 重置为「姓名/手机号一致性校验」）：

  | 审核结果 | 工单状态回填 | OCR 结果保存 | 前端提示 |
  | :--- | :--- | :--- | :--- |
  | 姓名✅ 手机号✅（100 分） | `已蓄水` | 是（保存到 ocrdata+ocrcheck） | — |
  | 姓名❌ 手机号✅（70 分） | `已蓄水` | 是（保存到 ocrdata+ocrcheck） | — |
  | 姓名✅ 手机号❌（0 分） | `待管理员审批` | 否 | 回写 `return_reason` |
  | 姓名❌ 手机号❌（0 分） | `已拒绝` | 否 | 回写 `return_reason` |
  | 号码重复命中 | `重复拒绝` | 否 | "存在相同号码，已拒绝提交，请重新上传" |
  | 图片缺失 / OCR 异常，连续失败满 3 次 | `待管理员审批` | — | 回写 `return_reason` |
  | 图片缺失 / OCR 异常，未满 3 次 | 保持 `待处理`（下轮重试） | — | — |

  **不做自动清理**：后端**不会**按时间自动清理 `已拒绝` 记录。`已拒绝` 记录连同其附件会一直保留，直到提交人调用 `POST /sc_ckxs/{row_id}/resubmit` 重新提交时才被删除（同一事务内还原 WiFi 点位 → 删除工单 → 事务提交后物理删除附件）。`重复拒绝` 状态的记录同理，需人工审查。
- **响应**:

无待处理记录时：
```json
{ "processed": false, "reason": "无待处理记录" }
```

审核通过 + OCR 已保存：
```json
{
  "processed": true,
  "detail": {
    "id": 19,
    "work_order_no": "CKXS-001",
    "status": "已蓄水",
    "score": 92.5,
    "errors": [],
    "ocr_saved": true
  }
}
```

查重命中（异步拒绝）：
```json
{
  "processed": true,
  "detail": {
    "id": 20,
    "work_order_no": "CKXS-002",
    "status": "重复拒绝",
    "score": 0.0,
    "errors": ["存在相同号码，已拒绝提交，请重新上传"],
    "ocr_saved": false
  }
}
```

### 17.10 数据模型 (ScCkxs)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID（只读） |
| `work_order_no` | `string` | 工单号（唯一） |
| `contact_phone` | `string` | 关键人手机号 |
| `contact_name` | `string` | 关键人姓名 |
| `contact_address` | `string` | 关键人住址 |
| `unit_door_number` | `string` | 具体单元门牌号 |
| `number_attribution` | `string` | 号码归属 |
| `package_tier` | `string` | 套餐档次 |
| `actual_consumption` | `decimal` | 实际消费 |
| `broadband_member_count` | `int` | 宽带成员数 |
| `next_appointment_time` | `datetime` | 预约下次办理时间 |
| `appointment_package_remark` | `string` | 备注预约套餐 |
| `app_imgs_path` | `string` | APP图片路径（上传接口返回的相对 URL） |
| `inquiry_comparison_path` | `string` | 问查算比单路径（上传接口返回的相对 URL） |
| `supplementary_info` | `string` | 补充信息 |
| `new_customer_intent` | `string` | 新增客户意向 |
| `work_order_status` | `string` | 工单状态：`待处理`（初始）→ `重复拒绝`（OCR 查重命中，前端提示"存在相同号码，已拒绝提交，请重新上传"）/ `已蓄水`（审核通过且已入库）/ `已拒绝`（姓名与手机号均未命中，保留至提交人重新提交时删除）/ `待管理员审批`（仅姓名命中或审核异常，需人工介入） |
| `return_reason` | `string` | 退回原因（工单被退回时的原因说明，管理员退回时填写） |
| `reviewer_name` | `string` | 审核人员：审核通过/拒绝时的操作人。自动审核为 `系统审核`，管理台人工审核为当前登录管理员姓名；状态回退到未审核时为 `null` |
| `submitter_name` | `string` | 提交人姓名 |
| `submitter_phone` | `string` | 提交人手机号 |
| `wifi_data_id` | `int` | 关联对应 `sc_wifi_data.id`（可选），用于将当前弃降登记工单关联到一条 WiFi 采样数据 |
| `create_time` | `datetime` | 创建时间（自动填充） |
| `update_time` | `datetime` | 更新时间（自动更新） |

### 17.11 微信小程序对接流程

1. 调用 `POST /sc_ckxs/upload/app_imgs` 上传 APP 图片，返回 `{"url": "/sc_ckxs/files/app_imgs/xxx.jpg"}`
2. 调用 `POST /sc_ckxs/upload/inquiry_comparison` 上传问查算比单，返回 `{"url": "/sc_ckxs/files/wcsb_imgs/xxx.pdf"}`
3. 将返回的 `url` 填入 `app_imgs_path` / `inquiry_comparison_path` 字段
4. 调用 `POST /sc_ckxs/` 创建登记记录 → **立即返回** `{"id": 21, "work_order_status": "待处理", "message": "提交成功，处理中"}`
5. 后台 `auto_audit`（30 秒内）自动处理：OCR 查重 → 审核评分 → 回填状态
6. **小程序端轮询获取结果**：通过 `GET /sc_ckxs/?submitter_phone=xxx` 定时（建议 3~5 秒）查询 `work_order_status` 变化：
   ```javascript
   // 轮询示例
   const checkStatus = setInterval(async () => {
     const res = await request('/sc_ckxs/', { submitter_phone: myPhone })
     const record = res.rows.find(r => r.id === submittedId)
     if (!record || record.work_order_status === '待处理') return  // 继续等待
     clearInterval(checkStatus)
     
     if (record.work_order_status === '重复拒绝') {
       wx.showModal({ title: '提交失败', content: '存在相同号码，已拒绝提交，请重新上传' })
     } else if (record.work_order_status === '已蓄水') {
       wx.showToast({ title: '审核通过' })
     } else if (record.work_order_status === '已拒绝') {
       // 管理后台审批拒绝时填写的退回原因随接口返回（return_reason 字段）
       wx.showModal({ title: '审核未通过', content: record.return_reason ? `原因：${record.return_reason}` : '请重新上传' })
     }
   }, 3000)
   ```
7. **小程序端图片展示**：小程序端需通过 `wx.downloadFile` 携带 token 下载到本地临时路径后再用 `<image>` 组件展示：
```javascript
wx.downloadFile({
  url: 'https://www.example.com/api/sc_ckxs/files/app_imgs/xxx.jpg',
  header: { Authorization: 'Bearer ' + token },
  success: (res) => {
    this.setData({ imgPath: res.tempFilePath })
  }
})
```
8. **Web/管理后台**：用 `<img>` 标签或浏览器打开 URL 即可查看（浏览器携带 Cookie/Session）
9. **被拒绝后重新提交**：当轮询到 `work_order_status === '已拒绝'`（管理后台审批拒绝，`return_reason` 为退回原因）时，用户重新编辑资料后可调用 `POST /sc_ckxs/{row_id}/resubmit` 重新开放工单——后端在同一事务内还原关联 WiFi 点位（`task_status → 任务进行中`、清空 `finished_at`）并删除该拒绝工单，随后用户需重新走步骤 1-4 提交。小程序端完整调用示例：
   ```javascript
   // 用户在"审核未通过"弹窗点击"重新提交"后调用
   function resubmitCkxs(rejectedId) {
     wx.request({
       url: `https://www.example.com/api/sc_ckxs/${rejectedId}/resubmit`,
       method: 'POST',
       header: { Authorization: 'Bearer ' + wx.getStorageSync('token') },
       success: (res) => {
         if (res.statusCode === 200) {
           const { code, message, data } = res.data
           if (code === 200) {
             // data = { wifi_data_id: 23282, task_status: '任务进行中', deleted_record_id: 123 }
             wx.showToast({ title: message || '工单已重新开放', icon: 'success' })
             // 工单已删除，重新引导用户走"上传图片 → 提交"流程
             navigateToSubmitPage()
           } else {
             wx.showModal({ title: '操作失败', content: message, showCancel: false })
           }
         } else {
           wx.showModal({ title: '操作失败', content: `HTTP ${res.statusCode}`, showCancel: false })
         }
       },
       fail: () => wx.showToast({ title: '网络异常，请重试', icon: 'none' }),
     })
   }
   ```
   - **错误码**：`400` 该工单不是退回状态（仅 `已拒绝`/`已驳回`/`重复拒绝` 可重提）；`403` 无权操作该工单（只能操作本人提交的工单）；`404` 记录不存在（工单可能已重提成功而被删除，或被管理后台删除）
   - ⚠️ **替换旧调用**：小程序端此前误调的 `PUT /api/sc/system/sc_wifi_data/{id}`（管理后台路径，小程序不可用）应全部删除，统一改为上面的 resubmit 调用

### 17.12 文件上传限制

| 上传接口 | 存储目录 | 允许类型 | 大小限制 | 访问路径 |
| :--- | :--- | :--- | :--- | :--- |
| `/sc_ckxs/upload/app_imgs` | `xcx_data/sc/ckxs/app_imgs/` | 图片 (jpg/png/gif/webp/bmp/**heic/heif**) | 5MB | `/sc_ckxs/files/app_imgs/` |
| `/sc_ckxs/upload/inquiry_comparison` | `xcx_data/sc/ckxs/wcsb_imgs/` | 图片 (jpg/jpeg/png/webp/**heic/heif**) + 文档 (pdf/doc/docx/xls/xlsx/ppt/pptx/txt/csv/odt/ods) | 20MB | `/sc_ckxs/files/wcsb_imgs/` |

#### HEIC/HEIF 自动转码（2026-09-23 起）

iPhone 拍摄或截图的照片默认为 HEIC，但小程序上传时常带 `.jpg` 扩展名与
`image/jpeg` MIME（"看起来是 JPG、实际是 HEIC"）。**服务端会在落盘前统一转码为 JPEG**，
调用方无需自行处理：

- 按 ISO-BMFF 魔数（`ftyp` + brand）识别，不依赖扩展名或 MIME；
- 转码后强制使用 `.jpg` 扩展名，文件名前缀（时间戳 + 随机串）保持不变；
- 转码后若超出大小限制，自动按 JPEG quality `92 → 82 → 72` 降级重试；
- **非 HEIC 文件原样透传**，不做重新编码或二次压缩（不损失画质）。

> 因此客户端**可以**直接上传 HEIC 原图；转码后管理台与小程序均可正常预览，
> OCR 审核也可正常读取。

---

## 17.B 话费账单 OCR 识别结果模块 (sc_ckxs_ocr)

提供话费账单 OCR 识别结果的保存与查询功能。OCR 审核通过后自动保存，同时支持手动调用 API。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。

### 数据库设计

三张数据库对象，一张视图对外查询：

| 对象 | 类型 | 说明 |
| :--- | :--- | :--- |
| `sc_ckxs_ocrdata` | 表 | 主表，一次 OCR 识别一条记录（`page_title` + `current_login_number` + `created_at`） |
| `sc_ckxs_ocrcheck` | 表 | 查重明细表，一个手机号/宽带账号一条（联合唯一索引防重） |
| `sc_ckxs_ocrview` | 视图 | 聚合视图，一次 OCR 显示一行（`mobile_numbers` 和 `broadband_accounts` 逗号拼接） |

**查重规则**：同一 `page_title` + 同一 `identifier_type` + 同一 `identifier_value` 在数据库中只能存在一次。插入重复值时 MySQL 返回 `1062 Duplicate entry`。

`identifier_type` 取值：`1`=手机号、`2`=宽带账号、`3`=**图片哈希（SHA-256）**。

> **图片哈希查重（`type=3`，2026-09-23 新增）**：在 OCR 识别**之前**先比对图片内容
> 的 SHA-256，命中则直接判 `重复拒绝` 并跳过整轮推理（省去约 13 秒）。
> **仅审核通过时**才写入哈希，即只有成功审核过的图才会被记住；
> 因此同一张图第二次提交会被拦下，但表单填错的图重新提交不会被阻断。

**级联删除**：`sc_ckxs_ocrcheck.ocr_result_id` 设置了 `ON DELETE CASCADE` 外键，删除主表记录时自动删除所有关联的查重明细。

### 自动审核集成流程

`POST /sc_ckxs/` 提交后，后台 `auto_audit`（30 秒循环）异步处理：

```
POST /sc_ckxs/                          auto_audit 后台（30s 循环）
  │                                        │
  ├─ 不 OCR，直接创建记录                  ├─ OCR 识别图像 + 提取号码
  │  work_order_status = '待处理'          │
  │                                        ├─ 查重（sc_ckxs_ocrcheck）
  └─ 立即返回 200                          │   ├─ 命中 → status = '重复拒绝'
     {"id": N,                             │   │   errors: "存在相同号码，
      "status": "待处理",                  │   │     已拒绝提交，请重新上传"
      "message": "提交成功，处理中"}        │   │   不入 ocrdata / ocrcheck
                                           │   └─ 未命中 ↓
                                           ├─ OCR 审核评分
                                           │   ├─ 通过 → 保存 ocrdata + ocrcheck
                                           │   │         status = '已蓄水'
                                           │   └─ 未通过 → status = '已拒绝'
                                           │               / '待管理员审批'
```

**关键设计**：
- 提交阶段：**不做 OCR**，立即返回，用户体验流畅
- 审核阶段：**查重优先于评分**，重复号码直接拒绝且不保存
- 前端通知：通过轮询 `work_order_status` 获取结果，无需额外消息系统

### 17.B.1 保存 OCR 识别结果

- **URL**: `/sc_ckxs_ocr/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 保存一次 OCR 识别结果。传入识别到的当前登录号、手机号列表、宽带账号列表。后端先查重，任意号码已存在则返回 `409 Conflict`，否则事务写入 `sc_ckxs_ocrdata` + `sc_ckxs_ocrcheck`。
- **明文请求体（加密前示例）**:
```json
{
  "page_title": "话费账单",
  "current_login_number": "13800000000",
  "mobile_numbers": ["13800000000", "13800000000", "13800000000"],
  "broadband_accounts": ["0825SNA2130755451", "0825SNA2114840869"]
}
```
- **字段说明**:
  - `page_title`: 页面标题，默认 `"话费账单"`
  - `current_login_number`: OCR 识别到的当前登录号（手机号）
  - `mobile_numbers`: 识别到的手机号列表
  - `broadband_accounts`: 识别到的宽带账号列表
  - `mobile_numbers` 和 `broadband_accounts` 不能同时为空
- **成功响应 (200)**: `OcrViewResponse`
```json
{
  "id": 1,
  "page_title": "话费账单",
  "current_login_number": "13800000000",
  "mobile_numbers": "13800000000,13800000000,13800000000",
  "broadband_accounts": "0825SNA2130755451,0825SNA2114840869",
  "identifier_count": 5,
  "created_at": "2026-07-24T21:25:00"
}
```
- **冲突响应 (409)**: `OcrSaveConflict`
```json
{
  "detail": "存在已录入的号码，请勿重复提交",
  "duplicates": [
    {"identifier_type": 1, "identifier_value": "13800000000", "existing_ocr_result_id": 3}
  ]
}
```
- **错误码**:
  - `400`: `mobile_numbers 和 broadband_accounts 不能同时为空`
  - `409`: 存在已录入的号码（`duplicates` 列表包含冲突详情）

### 17.B.2 获取 OCR 结果列表

- **URL**: `/sc_ckxs_ocr/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 分页查询 OCR 识别结果列表（基于 `sc_ckxs_ocrview` 视图），按 `created_at` 倒序排列。
- **参数**:
  - `keyword`: 关键词（可选），模糊匹配 `current_login_number`、`mobile_numbers`、`broadband_accounts`
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`，最大 `100`
- **响应**: `OcrPageResponse`
```json
{
  "rows": [
    {
      "id": 1,
      "page_title": "话费账单",
      "current_login_number": "13800000000",
      "mobile_numbers": "13800000000,13800000000,13800000000",
      "broadband_accounts": "0825SNA2130755451,0825SNA2114840869",
      "identifier_count": 5,
      "created_at": "2026-07-24T21:25:00"
    }
  ],
  "total": 1,
  "page_num": 1,
  "page_size": 20
}
```

### 17.B.3 获取单条 OCR 结果

- **URL**: `/sc_ckxs_ocr/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 根据 ID 获取单条 OCR 识别结果的详情。
- **错误码**:
  - `404`: `记录不存在`
- **响应**: `OcrViewResponse`

### 17.B.4 删除 OCR 结果

- **URL**: `/sc_ckxs_ocr/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 删除指定 OCR 识别结果。由于外键配置了 `ON DELETE CASCADE`，删除主表记录时自动级联删除所有关联的查重明细（`sc_ckxs_ocrcheck`），释放被占用的号码。
- **错误码**:
  - `404`: `记录不存在`
- **响应**:
```json
{ "message": "删除成功" }
```

### 17.B.5 数据模型

#### OcrViewResponse（视图响应）
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | OCR 结果 ID（只读） |
| `page_title` | `string` | 页面标题（固定 `"话费账单"`） |
| `current_login_number` | `string` | OCR 识别到的当前登录号 |
| `mobile_numbers` | `string` | 逗号分隔的所有手机号 |
| `broadband_accounts` | `string` | 逗号分隔的所有宽带账号 |
| `identifier_count` | `int` | 号码总数（手机号 + 宽带账号） |
| `created_at` | `datetime` | 创建时间 |

#### OcrSaveRequest（保存请求）
| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `page_title` | `string` | 否 | 页面标题，默认 `"话费账单"` |
| `current_login_number` | `string` | 是 | 当前登录号 |
| `mobile_numbers` | `list[string]` | 否 | 手机号列表 |
| `broadband_accounts` | `list[string]` | 否 | 宽带账号列表 |

#### OcrSaveConflict（冲突响应）
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `detail` | `string` | 错误描述 |
| `duplicates` | `list[OcrDuplicateInfo]` | 冲突号码列表 |

#### OcrDuplicateInfo（冲突明细）
| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `identifier_type` | `int` | 号码类型：`1`=手机号，`2`=宽带账号，`3`=图片哈希(SHA-256) |
| `identifier_value` | `string` | 冲突的号码值 |
| `existing_ocr_result_id` | `int` | 已存在的 OCR 结果 ID |

### 17.B.6 号码类型枚举
| 类型值 | 说明 |
| :--- | :--- |
| `1` | 手机号 |
| `2` | 宽带账号 |


---


## 18. 弃降管理模块 (sc_qjgl / 弃降管理)

提供弃降管理登记（`sc_qjgl` 表）的增删改查，以及现场视频、现场照片的文件上传与下载能力。同时提供身份证 OCR 识别代理接口，代理转发到 Ecloud 平台进行身份证识别。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。

### 18.0 文件下载（鉴权保护）
- **说明**：文件不直接暴露为静态资源，必须通过鉴权 API 端点下载，防止未授权访问。
- **视频下载**：`GET /sc_qjgl/files/video/{filename}`（需鉴权，仅支持视频）
- **照片下载**：`GET /sc_qjgl/files/imgs/{filename}`（需鉴权，仅支持图片）
- **鉴权**：`Authorization: Bearer <token>`
- **示例**:
  - `https://www.example.com/api/sc_qjgl/files/video/xxx.mp4`
  - `https://www.example.com/api/sc_qjgl/files/imgs/xxx.jpg`
- **小程序端展示**：由于 `<image>` / `<video>` 组件无法携带自定义请求头，小程序端需通过 `wx.downloadFile` 携带 token 下载到本地临时路径后再展示。

### 18.1 获取登记记录列表
- **URL**: `/sc_qjgl/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 分页查询弃降管理登记列表，按 ID 倒序排列。支持关键词搜索和精确过滤。每条记录包含打标资源三字段 `resource_primary` / `resource_secondary` / `resource_tertiary`；历史记录或未选择时统一返回空字符串 `""`。
- **参数**:
  - `keyword`: 关键词（可选），模糊匹配工单号、本网号码、客户姓名
  - `submitter_phone`: 提交人手机号（可选），精确等值过滤
  - `work_order_status`: 工单状态（可选），精确等值过滤
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`，最大 `100`
- **响应**: `ScQjglPageResponse`
```json
{
  "rows": [...],
  "total": 100,
  "page_num": 1,
  "page_size": 20
}
```

### 18.2 获取登记记录详情
- **URL**: `/sc_qjgl/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 根据 ID 获取单条弃降管理登记记录。未填写打标资源的记录，三字段返回空字符串 `""`。
- **错误码**:
  - `404`: `记录不存在`
- **响应**: `ScQjgl`

### 18.3 新增登记记录
- **URL**: `/sc_qjgl/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 创建一条新的弃降管理登记记录。**提交人姓名（submitter_name）和提交人联系方式（submitter_phone）由后端根据当前登录用户自动填充，前端无需传入**。通常前端先调用上传接口获取文件 URL，再将 URL 填入请求体。若当前工单对应一条 WiFi 采样数据，则可在请求体中附带 `wifi_data_id`，用于关联 `sc_wifi_data.id`。
- **打标资源（选填）**：`resource_primary` 一级科目名称、`resource_secondary` 二级科目名称、`resource_tertiary` 目标库编号（字符串）。未选择一级科目时可整体省略；仅选择一级科目时后两个字段传空字符串 `""`。目标库编号即使以数字传入也会按字符串保存。
- **明文请求体（加密前示例）**:
```json
{
  "work_order_no": "QJGL-20260626001",
  "local_number": "13800000001",
  "remote_number": "18900000001",
  "remote_attribution": "电信",
  "handling_entity": "某营业厅",
  "customer_name": "张三",
  "id_number": "110101199001011234",
  "address": "陕西省宝鸡市",
  "gender": "男",
  "ethnicity": "汉",
  "work_order_status": "待处理",
  "video_path": "/sc_qjgl/files/video/1719234000_abc123.mp4",
  "image_paths": "[\"/sc_qjgl/files/imgs/1719234001_def456.jpg\", \"/sc_qjgl/files/imgs/1719234002_ghi789.jpg\"]",
  "supplementary_info": "客户希望尽快办理弃降",
  "new_customer_intent": "有意向升级套餐",
  "resource_primary": "终端类",
  "resource_secondary": "终端类目标库-40进攻金币",
  "resource_tertiary": "99116823",
  "wifi_data_id": 123456
}
```
- **错误码**:
  - `400`: `创建失败: ...`
- **响应**: `ScQjgl`

### 18.4 修改登记记录
- **URL**: `/sc_qjgl/{row_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 更新指定登记记录。仅更新请求体中传入的字段（部分字段更新），其中 `wifi_data_id` 可用于补充或更新工单与 `sc_wifi_data.id` 的关联关系。
- **安全**: 仅允许记录提交人本人修改（`submitter_phone == current_user.phone`），他人修改返回 403。禁止写入外域 URL。
- **错误码**:
  - `403`: `无权修改他人记录`
  - `404`: `记录不存在`
  - `400`: `更新失败: ...`
- **响应**: `ScQjgl`

> **说明**：`reviewer_name` 为服务端维护字段，小程序端不可写入（不在 `ScQjglUpdate` 入参中）；自动审核与管理台审核时由后端回填。
>
> **附件覆盖清理（2026-11-25）**：PUT 时若 `video_path` 变了、或 `image_paths` 里有旧图不再出现，
> 这些「旧有新无」的物理文件会在同一事务内登记进 `sc_file_cleanup_queue`，事务提交后删除
> （失败自动重试）。仍被新列表引用的旧图不受影响。
>
> `image_paths` 为 JSON 数组字符串，外域 URL 校验会逐个元素判断，整体是内部路径即放行。

### 18.5 删除登记记录
- **URL**: `/sc_qjgl/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 删除指定登记记录，同时联动删除关联的物理文件（视频和照片）。
- **安全**: 仅允许记录提交人本人删除（`submitter_phone == current_user.phone`），他人删除返回 403。
- **响应**:
```json
{ "message": "删除成功" }
```
- **错误码**:
  - `403`: `无权删除他人记录`
  - `404`: `记录不存在`

### 18.6 重新提交被拒绝工单（resubmit，原单原地重提）
- **URL**: `/sc_qjgl/{row_id}/resubmit`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 工单被管理后台审批拒绝（`work_order_status = '已拒绝'`，含退回原因 `return_reason`）后，小程序端调用此接口重新开放工单。**同一数据库事务内**完成：
  1. 状态原地回退：`work_order_status → '待管理员审批'`，清空 `return_reason` 与 `reviewer_name`；**不重跑 OCR 自动审核**（自动审核只捞 `待处理`）
  2. 还原关联 WiFi 点位：`task_status → 任务进行中`、清空 `finished_at`，点位立即重新出现在待办工单
  3. **不删除记录**：`id` / `work_order_no` / `create_time` / 旧附件全部保留
  事务提交后清除 Dash WiFi 列表缓存。提交人随后用 `PUT /sc_qjgl/{row_id}` 覆盖新的视频/照片与表单字段；被替换掉的旧附件自动登记进清理队列并物理删除。

  > ⚠️ **行为变更（2026-11-25）**：旧实现是「删除被拒工单 → 小程序重新 POST 新工单」，会导致工单号/id 变化、管理端无法按同一工单追溯。现在**不要再 POST 新工单**，直接 PUT 原记录即可。
- **安全**: 仅允许工单提交人本人操作（`submitter_phone == current_user.phone`），且工单状态必须为 `已拒绝`/`已驳回`
- **响应**:
```json
{
  "code": 200,
  "message": "工单已重新开放，请修改后再次提交",
  "data": {
    "record_id": 123,
    "work_order_no": "SC_QJBB2026112509213886",
    "work_order_status": "待管理员审批",
    "wifi_data_id": 23282,
    "task_status": "任务进行中"
  }
}
```
- **错误码**:
  - `400`: `该工单不是退回状态`
  - `403`: `无权操作该工单`
  - `404`: `记录不存在`

### 18.7 上传现场视频
- **URL**: `/sc_qjgl/upload/video`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 视频文件（仅允许 `video/mp4`、`video/quicktime`、`video/x-msvideo`、`video/webm`、`video/x-matroska`、`video/mpeg`、`video/3gpp`）
- **加密传输**:
  - **请求**：不加密（`multipart/form-data` 不走 payload 解密）
  - **响应**：参与全局 AES 加密（若启用则返回 `payload`）
- **文件存储**: `xcx_data/sc/qjgl/video/`
- **描述**: 上传现场视频。文件通过鉴权端点 `/sc_qjgl/files/video/` 下载。
- **编码归一化（2026-12-04）**: 落盘后由后台线程自动转码为
  `H.264 + AAC / mp4`（`Codec=h264, pix_fmt=yuv420p, tag=avc1`）。
  手机默认拍摄的 HEVC/H.265 会被**强制**转换 —— Chromium 的 HEVC 硬解叠加层
  不支持 90°/270° 旋转，前端「旋转视频」会黑屏。
  - 转码异步、串行（`flock` 全局互斥）、`nice +10`、`ffmpeg -threads 2`；
    未转完前原视频仍可正常播放（原子替换，不会读到半个文件）
  - 已合规的视频仅在体积降到 90% 以下时才替换，避免二次有损编码
- **安全**: MIME 白名单校验 + 文件大小限制（100MB）+ 魔数签名防 Content-Type 伪造。
- **错误码**:
  - `400`: `仅支持视频格式（mp4/mov/avi/webm/mkv/mpg/3gp）`
- **响应**:
```json
{ "url": "/sc_qjgl/files/video/1719234000_abc123.mp4" }
```

### 18.8 上传现场照片
- **URL**: `/sc_qjgl/upload/image`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **请求体**: `multipart/form-data`
  - `file`: 图片文件（仅允许 `image/jpeg`、`image/png`、`image/gif`、`image/webp`、`image/bmp`）
- **加密传输**:
  - **请求**：不加密（`multipart/form-data` 不走 payload 解密）
  - **响应**：参与全局 AES 加密（若启用则返回 `payload`）
- **文件存储**: `xcx_data/sc/qjgl/imgs/`
- **描述**: 上传现场照片。仅支持图片格式，文件通过鉴权端点 `/sc_qjgl/files/imgs/` 下载。**多张照片需多次调用此接口**，将返回的多个 URL 组装为 JSON 数组字符串后填入 `image_paths` 字段。
- **错误码**:
  - `400`: `仅支持图片格式（jpg/png/gif/webp/bmp）`
- **响应**:
```json
{ "url": "/sc_qjgl/files/imgs/1719234001_def456.jpg" }
```

### 18.9 身份证 OCR 识别代理
- **URL**: `/sc_qjgl/idcard/recognize`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 接收前端 Base64 编码的身份证图片，代理转发到 Ecloud 平台（`https://ecloud.10086.cn/api/openapi-cardverify/v1/idcard`）进行 OCR 识别，透传 Ecloud 原始响应供前端解析。鉴权凭据从 `.env` 的 `[ydy_ocr]` 段读取（`ACCESS_KEY_APP_KEY` / `ACCESS_KEY_SECRET_KEY`）。
- **请求体**:
```json
{
  "image": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBD..."
}
```
- **Ecloud 响应示例**:
```json
{
  "state": "OK",
  "requestId": "test_request_id",
  "body": {
    "address": "陕西省宝鸡市",
    "ethnicity": "汉",
    "sex": "女",
    "authority": "签发机关",
    "name": "张良",
    "birth": "19XX年X月X日",
    "id": "430701197XXXXX",
    "validPeriod": "有效期限",
    "advancedInfo": {
      "idcard": ["base64...", "base64..."]
    }
  }
}
```
- **错误码**:
  - `500`: `OCR 服务未配置（缺少 Ecloud 鉴权凭据）`
  - `502`: `OCR 服务网络异常，请稍后重试` / `OCR 上游服务异常（xxx）`
  - `504`: `OCR 识别超时，请稍后重试`
- **说明**: 小程序前端已对接完成，通过此接口发送身份证图片，接收识别结果后自动填充客户姓名、性别、民族、住址、身份证号等字段。

### 18.10 数据模型 (ScQjgl)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID（只读） |
| `work_order_no` | `string` | 工单号（唯一） |
| `local_number` | `string` | 本网号码 |
| `submitter_name` | `string` | 提交人姓名（后端自动填充） |
| `submitter_phone` | `string` | 提交人联系方式（后端自动填充） |
| `remote_number` | `string` | 异网号码 |
| `remote_attribution` | `string` | 异网归属（异网运营商/区域） |
| `handling_entity` | `string` | 办理主体 |
| `customer_name` | `string` | 客户姓名 |
| `id_number` | `string` | 身份证号 |
| `address` | `string` | 住址 |
| `gender` | `string` | 性别 |
| `ethnicity` | `string` | 民族 |
| `work_order_status` | `string` | 工单状态 |
| `return_reason` | `string` | 退回原因（工单被退回时的原因说明，管理员退回时填写） |
| `reviewer_name` | `string` | 审核人员：审核通过/拒绝时的操作人。自动审核为 `系统审核`，管理台人工审核为当前登录管理员姓名；状态回退到未审核时为 `null` |
| `video_path` | `string` | 上传视频路径（上传接口返回的相对 URL） |
| `image_paths` | `string` | 上传现场其它照片路径（JSON 数组 URL 列表） |
| `wifi_data_id` | `int` | 关联对应 `sc_wifi_data.id`（可选），用于将当前弃降登记工单关联到一条 WiFi 采样数据 |
| `supplementary_info` | `string` | 补充信息 |
| `new_customer_intent` | `string` | 新增客户意向 |
| `create_time` | `datetime` | 创建时间（自动填充） |
| `update_time` | `datetime` | 更新时间（自动更新） |

### 18.11 微信小程序对接流程

1. 调用 `POST /sc_qjgl/upload/video` 上传现场视频，返回 `{"url": "/sc_qjgl/files/video/xxx.mp4"}`
2. 调用 `POST /sc_qjgl/upload/image` 上传现场照片（多张需多次调用），返回 `{"url": "/sc_qjgl/files/imgs/xxx.jpg"}`
3. 将视频 `url` 填入 `video_path` 字段；将多张照片的 URL 组装为 JSON 数组字符串填入 `image_paths` 字段，例如：`["/sc_qjgl/files/imgs/xxx.jpg", "/sc_qjgl/files/imgs/yyy.jpg"]`
4. 调用 `POST /sc_qjgl/idcard/recognize` 上传身份证 Base64 图片进行 OCR 识别，从返回的 `body` 中提取 `name`、`gender`、`ethnicity`、`address`、`id` 分别填入 `customer_name`、`gender`、`ethnicity`、`address`、`id_number` 字段
5. 调用 `POST /sc_qjgl/` 创建登记记录。若该工单对应一条 WiFi 采样数据，需在请求体中补充 `wifi_data_id`，其值为对应 `sc_wifi_data.id`。若工单被管理后台审批拒绝，退回原因随 `GET /sc_qjgl/` 查询结果返回（`return_reason` 字段），小程序端在 `work_order_status === '已拒绝'` 时读取该字段展示原因
6. **小程序端媒体展示**：由于 `<image>` / `<video>` 标签无法携带 `Authorization` 请求头，需要通过 `wx.downloadFile` 携带 token 下载到临时路径后再展示：
```javascript
wx.downloadFile({
  url: 'https://www.example.com/api/sc_qjgl/files/imgs/xxx.jpg',
  header: { Authorization: 'Bearer ' + token },
  success: (res) => {
    this.setData({ imagePath: res.tempFilePath })
  }
})
```
7. **Web/管理后台**：直接用 `<img>` / `<video>` 标签或浏览器打开 URL 即可（浏览器携带 Cookie/Session）
8. **被拒绝后重新提交（原单原地重提）**：当查询到 `work_order_status === '已拒绝'`（管理后台审批拒绝，`return_reason` 为退回原因）时，用户重新编辑资料后调用 `POST /sc_qjgl/{row_id}/resubmit` 重新开放工单——后端在**同一事务内**把该工单状态改回 `待管理员审批`（清空 `return_reason` / `reviewer_name`，不重跑 OCR），并还原关联 WiFi 点位（`task_status → 任务进行中`、清空 `finished_at`）；**记录本身不删除**，工单号与 id 不变。
   随后调用 `PUT /sc_qjgl/{row_id}` 覆盖新的视频/照片与表单字段即可（**不要再 `POST /sc_qjgl/` 新建工单**）。
   小程序端完整调用示例：
   ```javascript
   // 用户在"审核未通过"弹窗点击"重新提交"后调用
   function resubmitQjgl(rejectedId) {
     wx.request({
       url: `https://www.example.com/api/sc_qjgl/${rejectedId}/resubmit`,
       method: 'POST',
       header: { Authorization: 'Bearer ' + wx.getStorageSync('token') },
       success: (res) => {
         if (res.statusCode === 200) {
           const { code, message, data } = res.data
           if (code === 200) {
             // data = { record_id, work_order_no, work_order_status: '待管理员审批',
             //          wifi_data_id, task_status: '任务进行中' }
             wx.showToast({ title: message || '工单已重新开放', icon: 'success' })
             // 记录未删除：带上原 row_id 进入编辑页
             navigateToSubmitPage({ mode: 'resubmit', rowId: data.record_id })
           } else {
             wx.showModal({ title: '操作失败', content: message, showCancel: false })
           }
         } else {
           wx.showModal({ title: '操作失败', content: `HTTP ${res.statusCode}`, showCancel: false })
         }
       },
       fail: () => wx.showToast({ title: '网络异常，请重试', icon: 'none' }),
     })
   }

   // 编辑页保存：重提模式用 PUT 更新原记录（新上传的附件只需填新路径）
   function submitQjglEdit(rowId, payload) {
     wx.request({
       url: `https://www.example.com/api/sc_qjgl/${rowId}`,
       method: 'PUT',
       header: { Authorization: 'Bearer ' + wx.getStorageSync('token') },
       data: payload,   // 含 video_path / image_paths / 表单字段
     })
   }
   ```
   - **错误码**：`400` 该工单不是退回状态；`403` 无权操作该工单（只能操作本人提交的工单）；`404` 记录不存在（工单可能已被管理后台删除）
   - ⚠️ **已废弃的旧调用**：小程序端此前误调的 `PUT /api/sc/system/sc_wifi_data/{id}`（管理后台路径，小程序不可用）必须删除，统一改用上面的 resubmit 调用
   - ⚠️ **旧的「删除 + 重建」流程已作废**：重提成功后再 `POST /sc_qjgl/` 会产生一条全新工单，管理端无法按同一工单追溯历史

### 18.12 文件上传限制

| 上传接口 | 存储目录 | 允许类型 | 访问路径 |
| :--- | :--- | :--- | :--- |
| `/sc_qjgl/upload/video` | `xcx_data/sc/qjgl/video/` | 仅视频 (mp4/mov/avi/webm/mkv/mpg/3gp) | `/sc_qjgl/files/video/` |
| `/sc_qjgl/upload/image` | `xcx_data/sc/qjgl/imgs/` | 仅图片 (jpg/png/gif/webp/bmp) | `/sc_qjgl/files/imgs/` |

---

## 18.B 触客蓄水模块 (sc_xcbj / 触客蓄水)

提供触客蓄水（`sc_xcbj` 表）的增删改查功能，记录客户姓名和电话号码。该模块接口**强制要求鉴权**，且**默认参与全局加密传输**。

### 18.B.1 获取登记记录列表

- **URL**: `/sc_xcbj/`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 分页查询触客蓄水列表，按 ID 倒序排列。支持关键词搜索。
- **参数**:
  - `keyword`: 关键词（可选），模糊匹配客户姓名、电话号码、点位地址
  - `page_num`: 页码，默认 `1`
  - `page_size`: 每页条数，默认 `20`，最大 `100`
- **响应**: `ScXcbjPageResponse`
```json
{
  "rows": [
    {
      "id": 1,
      "customer_name": "张三",
      "phone_number": "13800138000",
      "wifi_data_id": 123456,
      "site_address": "XX路XX号",
      "create_time": "2026-07-16T12:00:00",
      "update_time": "2026-07-16T12:00:00"
    }
  ],
  "total": 100,
  "page_num": 1,
  "page_size": 20
}
```

### 18.B.2 获取登记记录详情

- **URL**: `/sc_xcbj/{row_id}`
- **Method**: `GET`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 根据 ID 获取单条触客蓄水记录。
- **错误码**:
  - `404`: `记录不存在`
- **响应**: `ScXcbj`

### 18.B.3 新增登记记录

- **URL**: `/sc_xcbj/`
- **Method**: `POST`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 创建一条新的触客蓄水记录。`customer_name` 和 `phone_number` 为必填字段。
  
  **WiFi 点位自动完结机制**：若请求体中带有 `wifi_data_id`，后端会在**同一个数据库事务**内完成两项操作：
  1. 校验 `wifi_data_id` 在 `sc_wifi_data` 表中是否存在 → 不存在则返回 `400`，不创建登记记录（无孤立数据）
  2. 创建 `sc_xcbj` 记录
  3. 将关联的 `sc_wifi_data.task_status` 更新为 `已完结`
  
  任意一步失败，整个事务回滚。
- **明文请求体（加密前示例）**:
```json
{
  "customer_name": "张三",
  "phone_number": "13800138000",
  "wifi_data_id": 123456,
  "site_address": "XX路XX号"
}
```
- **参数约束**:
  - `customer_name`: `string` **必填** — 客户姓名
  - `phone_number`: `string` **必填** — 电话号码
  - `wifi_data_id`: `int` 可选 — 关联的 `sc_wifi_data` 主键 ID
  - `site_address`: `string` 可选 — 点位地址
- **错误码**:
  - `400`: `关联的 WiFi 数据不存在`（`wifi_data_id` 在 `sc_wifi_data` 表中无对应记录，事务已回滚）
  - `400`: `创建失败: ...`（其他异常）
- **响应**: `ScXcbj`
```json
{
  "id": 1,
  "customer_name": "张三",
  "phone_number": "13800138000",
  "wifi_data_id": 123456,
  "site_address": "XX路XX号",
  "create_time": "2026-07-16T12:00:00",
  "update_time": "2026-07-16T12:00:00"
}
```

### 18.B.4 修改登记记录

- **URL**: `/sc_xcbj/{row_id}`
- **Method**: `PUT`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则请求体为 `{"payload":"..."}`）
- **描述**: 更新指定登记记录。仅更新请求体中传入的字段（部分字段更新）。
- **明文请求体（加密前示例）**:
```json
{
  "customer_name": "李四",
  "phone_number": "13900139000",
  "wifi_data_id": 123456,
  "site_address": "YY路YY号"
}
```
- **错误码**:
  - `404`: `记录不存在`
  - `400`: `更新失败: ...`
- **响应**: `ScXcbj`

### 18.B.5 删除登记记录

- **URL**: `/sc_xcbj/{row_id}`
- **Method**: `DELETE`
- **使用缓存**: 否
- **鉴权**: `Authorization: Bearer <token>`
- **加密传输**: 参与全局 AES 加密（若启用则响应为 `payload`）
- **描述**: 删除指定触客蓄水记录。
- **错误码**:
  - `404`: `记录不存在`
  - `400`: `删除失败: ...`
- **响应**:
```json
{ "message": "删除成功" }
```

### 18.B.6 数据模型 (ScXcbj)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `int` | 主键 ID（只读） |
| `customer_name` | `string` | 客户姓名 |
| `phone_number` | `string` | 电话号码 |
| `wifi_data_id` | `int` | 关联 `sc_wifi_data.id`（可选），用于将客户信息关联到一条 WiFi 采样数据。提交时若带此字段，会自动将对应 WiFi 点位的 `task_status` 置为 `已完结` |
| `site_address` | `string` | 点位地址（可选） |
| `create_time` | `datetime` | 创建时间（自动填充） |
| `update_time` | `datetime` | 更新时间（自动更新） |

---

## 20. WiFi任务与采样数据模块

> 所有接口需鉴权: `Authorization: Bearer <token>`, 参与全局AES加密(`{"payload":"..."}`)。
> 任务列表与采样数据为只读查询；`task_progress_detail` 字段独立路由 `/task_progress_detail/{task_id}`，支持完整 CRUD 操作（20.5 ~ 20.8），并提供 `/sc_wifi_tasklist/{task_id}/progress` 路径别名（20.8.1，小程序推荐用法）。查询接口支持 `include_time=true` 返回每次触客的服务端时间 `visit_time`（详见 20.5/20.8.1b）。

### 20.1 获取WiFi任务列表(分页)
- **URL**: `/sc_wifi_tasklist/`
- **Method**: `GET`
- **参数**: `page_num`(>=1,默认1), `page_size`(1-100,默认20), `task_name`(可选), `status`(可选), `service_center`(可选), `assigned_user_account`(可选)
- **响应**: `{"rows":[...], "total":N, "page_num":P, "page_size":S}`

### 20.2 获取WiFi任务详情
- **URL**: `/sc_wifi_tasklist/{task_id}`
- **Method**: `GET`
- **响应**: `{"code":200,"msg":"success","data":{...}}`
- **错误码**: 404=任务不存在

### 20.3 核心: 根据任务获取点位WiFi采样数据
- **URL**: `/sc_wifi_tasklist/{task_id}/wifi-data`
- **Method**: `GET`
- **描述**: 解析任务 `point_coords` JSON(格式`[{"id":123,"lat":30.5,"lng":105.5}]`), 提取点位ID批量查询 `sc_wifi_data`, 返回完整WiFi采样数据(42字段含 `ckxs_work_order_status`)。用于小程序地图展示WiFi采样点位详情及CKXS工单状态。
- **业务逻辑**: 查任务 -> 解析point_coords JSON -> 提取[id列表] -> 批量查sc_wifi_data
- **响应**: `{"code":200,"msg":"success","data":[ScWifiDataOut,...]}` (每条数据额外包含 `ckxs_work_order_status` 字段)
- **错误码**: 400=任务不存在或point_coords格式异常

### 20.4 按点位ID查单条WiFi采样数据
- **URL**: `/sc_wifi_tasklist/point/{data_id}`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 根据 `point_coords[].id`（即 `sc_wifi_data.id`）直接查询单条WiFi采样数据的42字段详情（含 ckxs_work_order_status）。用于小程序点击地图标记后弹窗展示详情。
- **参数**: `data_id` — 点位ID（来自 `point_coords` JSON 中的 `id` 字段或 `sc_wifi_data.id`）
- **响应**: `{"code":200,"msg":"success","data":{...}}`
- **错误码**: 404=点位数据不存在

### 🆕 20.5 获取任务进度详情（Read）
- **URL**: `/task_progress_detail/{task_id}`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 获取指定任务的 `task_progress_detail` 字段值，记录每个点位的多次触客情况。
- **参数**: `task_id` — 任务ID；`include_time`（可选，boolean，默认 `false`）
  - 不传或 `false`：保持既有「次数 → 状态字符串」结构（与历史版本完全一致，旧客户端不受影响）
  - `true`：每次触客的值变为 `{"visit_status": ..., "visit_time": ...}` 对象；`visit_time` 为服务端在触客记录创建时生成并持久化的时间（Asia/Shanghai，带时区，如 `2026-09-01T10:12:30+08:00`）；老记录无可靠时间时返回 `null`（**不做回填**）
- **响应示例**:
```json
{
  "code": 200,
  "msg": "success",
  "data": {
    "123": {
      "第一次": "不在家",
      "第二次": "不在家",
      "第三次": "已完成"
    },
    "456": {
      "第一次": "已完成"
    }
  }
}
```
- **响应示例（`?include_time=true`）**:
```json
{
  "code": 200,
  "msg": "success",
  "data": {
    "115427": {
      "第一次": {"visit_status": "不在家（客户长期出差）", "visit_time": "2026-09-01T10:12:30+08:00"},
      "第二次": {"visit_status": "不在家（客户临时外出）", "visit_time": "2026-09-02T14:30:00+08:00"},
      "第三次": {"visit_status": "已完成", "visit_time": "2026-09-03T09:05:07+08:00"}
    },
    "15376": {
      "第一次": {"visit_status": "不在家（荒废）", "visit_time": null}
    }
  }
}
```
- **数据格式说明**:
  - 键（Key）：点位ID（对应 `point_coords` 中的 `id`）
  - 值（Value）：触客记录对象
    - 键：触客次数（如"第一次"、"第二次"）
    - 值：触客状态（如"不在家"、"已完成"）；`include_time=true` 时为 `{visit_status, visit_time}` 对象
  - **待办打卡标记**：筛选某点位「不在家」开头（含"不在家（具体原因）"）的触客记录，取最新一条的 `visit_time` 生成"10分钟前已打卡"等文案（文案由前端换算）；历史列表仍展示每次触客各自的时间，互不覆盖
  - **换手机/重登/清缓存**：时间仅存服务端数据库（`biz_CoreData.sc_task_progress_visit`），重新登录后仍可查到
- **错误码**: 400=任务不存在
- **小程序调用示例**:
```javascript
wx.request({
  url: 'https://www.example.com/api/task_progress_detail/' + taskId,
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  success(res) {
    if (res.statusCode === 200) {
      const progress = res.data.data
      // progress 格式: {"123": {"第一次": "不在家", ...}, "456": {...}}
      console.log('进度详情:', progress)
    }
  }
})

// 需要触客时间（历史记录展示 / 待办打卡标记）时附加 include_time=true
wx.request({
  url: 'https://www.example.com/api/task_progress_detail/' + taskId + '?include_time=true',
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  success(res) {
    // res.data.data["115427"]["第一次"] === { visit_status: '不在家（客户长期出差）', visit_time: '2026-09-01T10:12:30+08:00' }
  }
})
```

### 🆕 20.6 设置任务进度详情（Create - 追加单条触客记录）
- **URL**: `/task_progress_detail/{task_id}`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 向指定任务的 `task_progress_detail` 字段追加单条触客记录。若该点位已存在记录则覆盖对应触客次数的状态。
- **触客时间（visit_time，2026-09-03 新增）**: 服务端在触客记录创建成功时自动生成时间并持久化到 `biz_CoreData.sc_task_progress_visit`（按 `task_id + point_id + visit_count` 唯一关联，与状态写入同一事务）。每次触客独立保存、互不覆盖；同一条记录重复同步（重试）时**保留首次时间**，仅状态可更新。本接口**无需新增任何请求参数**，旧客户端不受影响。
- **参数**: `task_id` — 任务ID
- **请求体**（JSON）:
```json
{
  "point_id": "123",
  "visit_count": "第一次",
  "visit_status": "不在家"
}
```
- **字段说明**:
  | 字段 | 类型 | 必填 | 说明 |
  | :--- | :--- | :--- | :--- |
  | `point_id` | string | 是 | 点位ID（对应 `point_coords` 中的 `id`） |
  | `visit_count` | string | 是 | 触客次数（如"第一次"、"第二次"、"第三次"） |
  | `visit_status` | string | 是 | 触客状态（如"不在家"、"已完成"、"已蓄水"）。传"已蓄水"时后端自动按审核状态归一化存储：工单未通过 → `已蓄水（审核中）`；工单已审核通过 → `已蓄水（审核通过）` |
- **响应示例**:
```json
{
  "code": 200,
  "msg": "触客记录设置成功：点位123 - 第一次 - 不在家"
}
```
- **错误码**: 400=任务不存在或缺少必要参数
- **小程序调用示例**:
```javascript
// 追加单条触客记录：点位123的第一次触客状态为"不在家"
wx.request({
  url: 'https://www.example.com/api/task_progress_detail/' + taskId,
  method: 'POST',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: {
    point_id: '123',
    visit_count: '第一次',
    visit_status: '不在家'
  },
  success(res) {
    if (res.statusCode === 200) {
      wx.showToast({ title: '记录成功' })
    } else {
      wx.showToast({ title: res.data.msg || '操作失败', icon: 'error' })
    }
  }
})
```

### 🆕 20.7 整体替换任务进度详情（Update）
- **URL**: `/task_progress_detail/{task_id}`
- **Method**: `PUT`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 整体替换指定任务的 `task_progress_detail` 字段。传入完整的进度对象，原有数据将被覆盖。
- **触客时间**: 替换后新出现的触客次数保存当前服务端时间；已存在的次数（同 `task_id + point_id + visit_count`）**保留原时间**，不会被替换操作改写。
- **参数**: `task_id` — 任务ID
- **请求体**（JSON）:
```json
{
  "task_progress_detail": {
    "123": {
      "第一次": "已完成"
    },
    "456": {
      "第一次": "不在家",
      "第二次": "已完成"
    }
  }
}
```
- **字段说明**:
  | 字段 | 类型 | 必填 | 说明 |
  | :--- | :--- | :--- | :--- |
  | `task_progress_detail` | object | 是 | 完整的进度对象，键为点位ID，值为触客记录对象 |
- **响应示例**:
```json
{
  "code": 200,
  "msg": "任务进度详情替换成功"
}
```
- **错误码**: 400=任务不存在或 JSON 格式无效
- **小程序调用示例**:
```javascript
// 整体替换进度详情（传入完整对象，原有数据被覆盖）
wx.request({
  url: 'https://www.example.com/api/task_progress_detail/' + taskId,
  method: 'PUT',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: {
    task_progress_detail: {
      '123': { '第一次': '已完成' },
      '456': { '第一次': '不在家', '第二次': '已完成' }
    }
  },
  success(res) {
    if (res.statusCode === 200) {
      wx.showToast({ title: '替换成功' })
    }
  }
})
```

### 🆕 20.8 清空任务进度详情（Delete）
- **URL**: `/task_progress_detail/{task_id}`
- **Method**: `DELETE`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 清空指定任务的 `task_progress_detail` 字段（设为 null）。同时删除该任务在 `sc_task_progress_visit` 中的全部触客时间明细，不残留孤儿记录。
- **参数**: `task_id` — 任务ID
- **响应示例**:
```json
{
  "code": 200,
  "msg": "任务进度详情已清空"
}
```
- **错误码**: 400=任务不存在
- **小程序调用示例**:
```javascript
// 清空任务进度详情
wx.request({
  url: 'https://www.example.com/api/task_progress_detail/' + taskId,
  method: 'DELETE',
  header: { 'Authorization': 'Bearer ' + token },
  success(res) {
    if (res.statusCode === 200) {
      wx.showToast({ title: '已清空' })
    }
  }
})
```

### 🆕 20.8.1 任务进度更新 — 推荐路径别名 `/sc_wifi_tasklist/{task_id}/progress`

> **背景**：小程序按 `PUT /api/sc_wifi_tasklist/{task_id}/progress` 调用进度同步（与管理台接口路径风格一致）。该路径已在后端正式支持，与 20.5/20.6 的 `/task_progress_detail` 路径**完全等价**（内部复用同一服务），小程序无需发版即可使用。两条路径并存，任选其一。

#### 20.8.1a 更新任务进度（追加单条触客记录）
- **URL**: `/sc_wifi_tasklist/{task_id}/progress`
- **Method**: `PUT`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 向指定任务的 `task_progress_detail` 字段追加单条触客记录。同一点位多次触客**累积不覆盖**（每次触客一条记录）。与管理台 `PUT /api/sc/system/sc_wifi_tasklist/{task_id}/progress` 请求体契约一致。每次触客的服务端时间 `visit_time` 自动生成并持久化（同 20.6），重复同步同一条记录保留首次时间。
- **请求体**（JSON）:
```json
{
  "point_id": 123,
  "visit_count": "第一次",
  "visit_status": "不在家"
}
```
- **字段说明**:
  | 字段 | 类型 | 必填 | 说明 |
  | :--- | :--- | :--- | :--- |
  | `point_id` | string/number | 是 | 点位ID（对应 `point_coords` 中的 `id`，数字或字符串均可，后端统一归一化） |
  | `visit_count` | string/number | 是 | 触客次数（如"第一次"、"第二次"） |
  | `visit_status` | string/number | 是 | 触客状态（如"不在家"、"已完成"、"已蓄水"）。传"已蓄水"时后端自动按审核状态归一化存储（同 20.6） |
- **响应示例**:
```json
{
  "code": 200,
  "msg": "触客记录更新成功：点位123 - 第一次 - 不在家"
}
```
- **错误码**: 400=任务不存在或缺少必要参数（msg 会指明缺失字段）
- **小程序调用示例**:
```javascript
// 触客蓄水提交后同步任务进度：点位123的第一次触客状态为"不在家"
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/' + taskId + '/progress',
  method: 'PUT',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: {
    point_id: 123,
    visit_count: '第一次',
    visit_status: '不在家'
  },
  success(res) {
    if (res.statusCode === 200 && res.data.code === 200) {
      wx.showToast({ title: '进度已同步' })
    } else {
      wx.showToast({ title: (res.data && res.data.msg) || '操作失败', icon: 'error' })
    }
  }
})
```

#### 20.8.1b 获取任务进度详情
- **URL**: `/sc_wifi_tasklist/{task_id}/progress`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 读取指定任务的完整进度详情，响应结构同 20.5。支持可选参数 `include_time`（默认 `false`），传 `true` 时每次触客返回 `{visit_status, visit_time}` 对象（老记录 `visit_time` 为 `null`），语义与 20.5 完全一致；两条查询路径读写同一份数据，返回一致。
- **响应示例**:
```json
{
  "code": 200,
  "msg": "success",
  "data": {
    "123": { "第一次": "不在家", "第二次": "已完成" }
  }
}
```
- **响应示例（`?include_time=true`）**:
```json
{
  "code": 200,
  "msg": "success",
  "data": {
    "123": {
      "第一次": {"visit_status": "不在家", "visit_time": "2026-09-01T10:12:30+08:00"},
      "第二次": {"visit_status": "已完成", "visit_time": "2026-09-03T09:05:07+08:00"}
    }
  }
}
```
- **小程序调用示例**:
```javascript
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/' + taskId + '/progress',
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  success(res) {
    if (res.statusCode === 200) {
      const progress = res.data.data
      // progress 格式: {"123": {"第一次": "不在家", ...}}
    }
  }
})
```

### 20.9 数据模型 - ScWifiDataOut (共42字段)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键 |
| `date` | date | 采样日期 |
| `city` | string | 地市 |
| `district` | string | 区县 |
| `service_center` | string | 服务中心 |
| `market_grid` | string | 市场网格 |
| `wifi_mac` | string | WiFi Mac |
| `wifi_operator` | string | WIFI运营商 |
| `longitude` | float | wifi设备经度 |
| `latitude` | float | wifi设备纬度 |
| `building_id` | string | 归属楼宇ID |
| `property_id` | string | 归属物业点ID |
| `village_id` | string | 归属自然村ID |
| `grid_id` | string | 所属自然村CH端质差分析 |
| `micro_grid_id` | string | WIFI设备覆盖分析 |
| `connected_devices` | int | 连接手机数 |
| `strongest_signal` | float | 最强信号(dBm) |
| `total_samples` | int | WIFI总采样点 |
| `poor_samples` | int | WIFI质差采样点(-70) |
| `poor_sample_ratio` | float | WIFI质差采样点占比(-70) |
| `my_broadband_other_number` | int | 我宽异号数数 |
| `other_broadband_my_number` | int | 异宽我号数数 |
| `my_broadband_my_number` | int | 我宽我号数数 |
| `other_broadband_other_number` | int | 异宽异号数数 |
| `samples_8_13` | int | WIFI采样点数(8~13点) |
| `samples_13_18` | int | WIFI采样点数(13~18点) |
| `samples_18_23` | int | WIFI采样点数(18~23点) |
| `samples_other` | int | WIFI采样点数(其他时段) |
| `sample_ratio_8_13` | float | WIFI采样点占比(8~13点) |
| `sample_ratio_13_18` | float | WIFI采样点占比(13~18点) |
| `sample_ratio_18_23` | float | WIFI采样点占比(18~23点) |
| `sample_ratio_other` | float | WIFI采样点占比(其他时段) |
| `concentration_period` | string | WIFI用户集中时段 |
| `concentration_days_8_13` | int | WIFI用户集中天数(8~13点) |
| `concentration_days_13_18` | int | WIFI用户集中天数(13~18点) |
| `concentration_days_18_23` | int | WIFI用户集中天数(18~23点) |
| `concentration_days_other` | int | WIFI用户集中天数(其他时段) |
| `task_status` | string | 任务状态 |
| `created_at` | datetime | 创建时间 |
| `updated_at` | datetime | 更新时间 |
| `finished_at` | datetime | 完成时间 |
| `ckxs_work_order_status` | string? | ⭐ 关联的最新CKXS工单状态（取update_time最新/id最大的一条CKXS记录；无关联时为null） |

### 20.10 CKXS工单状态同步 & 微信小程序对接指引

#### CKXS → WiFi 状态同步

CKXS工单状态变更时自动同步 `sc_wifi_data.task_status`（同一事务）：

| CKXS `work_order_status` | → WiFi `task_status` |
| :--- | :--- |
| `已蓄水` | `已蓄水` |
| `待处理` / `已拒绝` / `待管理员审批` | `任务进行中` |

触发点：`POST /sc_ckxs/auto-audit`、`PUT /sc_ckxs/{row_id}`，以及 CKXS 记录的 INSERT/UPDATE ORM 事件。

#### XCBJ → WiFi 状态同步

`POST /sc_xcbj`（小程序提交客户信息）带有 `wifi_data_id` 时，会在**同一数据库事务**内校验 WiFi 数据是否存在并将对应 `sc_wifi_data.task_status` 更新为 `已完结`。`wifi_data_id` 不存在时返回 `400` 并回滚事务，不会产生孤立登记记录。

#### WiFi task_status → task_progress_detail 联动（Dash 管理后台）

当 `sc_wifi_data.task_status` 变为 **`已蓄水`** 或 **`已完结`** 时（无论通过 CKXS 同步、管理后台编辑、XCBJ 联动等任意入口），Dash-FastAPI-Admin 后端通过 ORM `before_update` 事件自动在 `sc_wifi_tasklist.task_progress_detail` 中追加一条 `"第N次": "<状态>"` 记录（N 根据已有记录数自动递增，纯追加不覆盖）。**自动追加的记录同样在同事务内保存服务端生成的 `visit_time`**（写入 `sc_task_progress_visit`，唯一键冲突时保留首次时间），与小程序手动提交的触客记录时间口径一致。

**完整链路**：
```
小程序提交 sc_ckxs → work_order_status = '已蓄水'
    → Functions_web ORM 事件 → sc_wifi_data.task_status = '已蓄水'
        → Dash 管理后台 ORM 事件 → task_progress_detail 追加 "第N次": "已蓄水"

小程序提交 sc_xcbj（带 wifi_data_id）
    → Functions_web 事务内 → sc_wifi_data.task_status = '已完结'
        → Dash 管理后台 ORM 事件 → task_progress_detail 追加 "第N次": "已完结"
```

**「已蓄水」审核状态（2026-08-22 新增）**：
- 进度写入时若触客状态为 `已蓄水`，后端自动按审核状态归一化：
  - 工单未通过（待管理员审批/待处理/已拒绝/无工单）→ 存储为 `已蓄水（审核中）`
  - 工单已审核通过 → 存储为 `已蓄水（审核通过）`
- 审核通过时（小程序 auto-audit 或管理台审核），同一条 `已蓄水（审核中）` 自动升级为 `已蓄水（审核通过）`，**不追加第二条**。
- 小程序端提交时看到的是"已蓄水（审核中）"；管理台审核通过后刷新即为"已蓄水（审核通过）"。
- 管理台 frontend-sc 地图管理对历史裸值 `已蓄水` 也会按点位状态动态标注审核状态展示。

#### 小程序任务分组

基于 `ckxs_work_order_status` 字段：

| `ckxs_work_order_status` | 分组 | 展示 |
| :--- | :--- | :--- |
| `已蓄水` | 已办工单 | 已蓄水 |
| `已拒绝` | 退回工单 | 已退回 |
| 其他 / null | 待办工单 | 任务进行中 |

#### 调用示例(wx.request):

```javascript
// 1. 获取任务列表
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/',
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  data: { page_num: 1, page_size: 20 },
  success: (res) => { console.log(res.data.rows) }
})

// 2. 获取任务详情
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/' + taskId,
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  success: (res) => {
    // res.data.data.point_coords 包含点位坐标JSON
  }
})

// 3. 根据任务获取所有点位WiFi采样数据
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/' + taskId + '/wifi-data',
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  success: (res) => {
    if (res.data.code === 200) {
      const points = res.data.data
      // points[i].longitude, points[i].latitude 用于地图标记
      // points[i].wifi_mac, points[i].strongest_signal 等为详细属性
    }
  }
})

// 4. 点击地图标记 → 按点位ID查单条详情
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/point/' + pointId,
  method: 'GET',
  header: { 'Authorization': 'Bearer ' + token },
  success: (res) => {
    if (res.data.code === 200) {
      const point = res.data.data
      // 单条WiFi采样数据的42字段完整详情（含 ckxs_work_order_status）
    }
  }
})
```

```javascript
// 5. 更新WiFi数据 task_status（小程序端状态变更）
wx.request({
  url: 'https://www.example.com/api/sc_wifi_tasklist/point/' + pointId + '/status',
  method: 'PATCH',
  header: {
    'Authorization': 'Bearer ' + token,
    'Content-Type': 'application/json'
  },
  data: { task_status: '已蓄水' },  // 可填 "已蓄水" / "任务进行中"
  success: (res) => {
    if (res.data.code === 200) {
      console.log('状态更新成功:', res.data.data)
    }
  }
})
```

#### 接口：更新WiFi数据状态

```
PATCH /sc_wifi_tasklist/point/{point_id}/status
```

| 参数 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `point_id` | int | ✅ | WiFi数据记录ID（路径参数） |
| `task_status` | string | ✅ | 新状态值，如 "已蓄水" / "任务进行中"（请求体） |

响应示例：
```json
{
  "code": 200,
  "msg": "状态更新成功",
  "data": {"id": 123, "task_status": "已蓄水"}
}
```

> ⚠️ 此接口仅更新 `sc_wifi_data.task_status` 字段，不影响 CKXS 工单状态。
> CKXS → WiFi 的自动同步仍通过 `POST /sc_ckxs/auto-audit` 和 `PUT /sc_ckxs/{row_id}` 触发。

**注意事项**:
- 所有接口均需 `Authorization: Bearer <token>` 鉴权(参考17.1节)
- 如启用全局AES加密, 响应体为 `{"payload":"..."}` 格式, 前端需解密(参考17.5节)
- `token` 通过 `/auth/wechat/phone-login` 接口获取(参考17.3节)
- `access_token` 过期后(15分钟)调用 `/auth/refresh` 续期(参考17.4节)

---

## 21. 蓝军收集模块 (sc_ljsj)

提供蓝军信息（`sc_ljsj` 表）的提交、本人列表、本人详情、更新与删除（物理删除，不可恢复）。接口**强制鉴权**，并在**应用权限**层面校验 `ljsj` 应用授权（见 2.1.1），未注册或未授权一律 `403`，不会因为前端未上架而默认放行。

- **数据范围**: 普通用户只能读取/修改/删除**本人**记录（服务端按 Token 中的用户 ID 限定，不依赖前端过滤）。
- **加密传输**: POST/PUT 请求体参与全局 AES 加密（`{"payload":"..."}`）；GET 支持 `payload` 查询参数解密；响应参与全局加密（若启用则为 `{"payload":"..."}`）。
- **时间口径**: 业务时间统一为 `Asia/Shanghai`；`submitted_at` / `reviewed_at` 由服务端生成，返回 `YYYY-MM-DD HH:mm:ss`。
- **幂等**: 创建接口必须携带 `X-Idempotency-Key`，按「用户 + 模块 + key」唯一登记。

### 21.1 创建蓝军信息

- **URL**: `/sc_ljsj/`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>` + `ljsj` 应用授权
- **必填请求头**: `X-Idempotency-Key: <本次提交UUID>`（重试时保持不变，最长 64 字符）
- **状态码**: `201` 首次创建 / `200` 幂等重放（同 key 同正文）
- **明文请求体（加密前示例）**:
```json
{
  "info_type": "政策类",
  "info_name": "某区域业务政策调整",
  "info_brief": "政策内容、适用区域和有效期说明。",
  "attachments": [{"file_id": "3f2b9c...uuid"}]
}
```
- **字段约束**:
  | 字段 | 类型 | 必填 | 约束 |
  | :--- | :--- | :--- | :--- |
  | `info_type` | string | 是 | 仅支持 `作战类` / `通报类` / `政策类` / `基础信息类` / `网络类` |
  | `info_name` | string | 是 | 去首尾空格后非空，≤100 字符 |
  | `info_brief` | string | 是 | 去首尾空格后非空，≤1000 字符 |
  | `attachments` | array | 否 | `[{file_id}]`，可为空数组；总数 ≤10，图片 ≤9，普通文件 ≤5，**禁止视频** |
- **响应**: `ScLjsj`（见 21.6），包含 `receipt_no`、`status`、`submitted_at`、`attachments`
- **错误码**:
  | 状态码 | error_code | 说明 |
  | :--- | :--- | :--- |
  | 403 | `APP_NOT_REGISTERED` | `ljsj` 应用未在 `sys_app` 注册 |
  | 403 | `APP_PERMISSION_DENIED` | 当前用户无蓝军收集访问权限 |
  | 409 | `IDEMPOTENCY_PAYLOAD_MISMATCH` | 相同幂等键但请求正文不同 |
  | 422 | `IDEMPOTENCY_KEY_REQUIRED` | 缺少 `X-Idempotency-Key` |
  | 422 | `FILE_NOT_FOUND` / `FILE_ALREADY_BOUND` / `FILE_NOT_OWNED` | 附件不存在 / 已绑定其他记录 / 非本人上传 |
  | 422 | `TOO_MANY_ATTACHMENTS` / `TOO_MANY_IMAGES` / `TOO_MANY_DOCUMENTS` | 附件数量超限 |
  | 422 | `VIDEO_NOT_ALLOWED` | 上传了视频 |

### 21.2 获取本人蓝军信息列表

- **URL**: `/sc_ljsj/`
- **Method**: `GET`
- **使用缓存**: 否
- **参数**:
  - `page`: 页码（默认 `1`）
  - `page_size`: 每页条数（默认 `20`，范围 `1~100`）
  - `keyword`: 关键词（可选），模糊匹配 `info_name`、`info_brief`
  - `status`: 状态（可选），`submitted` / `reviewed`
  - `start_at`: 提交时间起（含），支持 `YYYY-MM-DD`、`YYYY-MM-DD HH:mm[:ss]`
  - `end_at`: 提交时间止（含），`YYYY-MM-DD` 视为当日 `23:59:59`
- **排序**: 固定 `submitted_at DESC, id DESC`
- **响应**:
```json
{
  "total": 2,
  "rows": [
    {
      "id": 12,
      "receipt_no": "sc_lgsj_2026102811300042",
      "info_type": "政策类",
      "info_name": "某区域业务政策调整",
      "status": "submitted",
      "branch_name": "遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心",
      "submitted_at": "2026-10-28 11:30:00",
      "attachment_count": 1
    }
  ],
  "page": 1,
  "page_size": 20
}
```

### 21.3 获取本人蓝军信息详情

- **URL**: `/sc_ljsj/{record_id}`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>` + `ljsj` 应用授权
- **描述**: 只返回本人记录；不属于本人或已删除时统一返回 `404`（不泄露记录是否存在）
- **响应**: `ScLjsj`（含完整 `attachments` 元信息）
- **错误码**:
  - `404` `REPORT_NOT_FOUND`: 记录不存在或不在可访问范围

### 21.4 更新本人蓝军信息

- **URL**: `/sc_ljsj/{record_id}`
- **Method**: `PUT`
- **鉴权**: `Authorization: Bearer <token>` + `ljsj` 应用授权
- **描述**: 仅更新传入字段；`info_type` / `info_name` / `info_brief` 规则同创建
- **限制**: 已审查（`status='reviewed'`）记录不可修改
- **响应**: 更新后的 `ScLjsj`
- **错误码**:
  - `404` `REPORT_NOT_FOUND`
  - `409` `REPORT_LOCKED`: 记录已审查，不能修改

### 21.5 删除本人蓝军信息（物理删除）

- **URL**: `/sc_ljsj/{record_id}`
- **Method**: `DELETE`
- **鉴权**: `Authorization: Bearer <token>` + `ljsj` 应用授权
- **描述**: **物理删除**记录（`DELETE` 行，不可恢复），**同时回收其绑定附件**：附件 `status` 置 `deleted`、写 `deleted_at`、删除 `sc_collection_file_bind` 绑定行，三者与记录删除**在同一事务**内完成；事务提交后再删除磁盘文件。物理文件删除失败仅记录日志，不回滚已经成功的业务删除。
- **工单编号**: 由 `sc_collection_receipt_seq` 独立计数，删除记录**不会**导致工单编号复用。
- **限制**: 已审查记录不可删除
- **响应**:
```json
{ "id": 12, "deleted": true }
```
- **错误码**:
  - `404` `REPORT_NOT_FOUND`
  - `409` `REPORT_LOCKED`: 记录已审查，不能删除

### 21.6 数据模型 (ScLjsj)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键 ID（只读） |
| `receipt_no` | string | 工单编号 `sc_lgsj_YYYYMMDDHHmmssNN`，数据库唯一 |
| `status` | string | `submitted`（已提交）/ `reviewed`（已审查） |
| `submitted_at` | datetime | 提交时间（服务端生成，`YYYY-MM-DD HH:mm:ss`） |
| `info_type` | string | 信息类型（5 种枚举） |
| `info_name` | string | 信息名称（≤100） |
| `info_brief` | string | 信息简述（≤1000） |
| `created_by` | int | 提交人用户 ID |
| `created_by_name` | string | 提交人姓名快照 |
| `branch_name` | string | **所属部门** — 提交人所属 4 级部门树全路径，服务端按提交人手机号自动填充（如 `遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心`），客户端不可指定 |
| `reviewed_by_name` | string | 审查人姓名快照（未审查为 `null`） |
| `reviewed_at` | datetime | 审查时间（未审查为 `null`） |
| `review_remark` | string | 审查备注 |
| `attachments` | array | 附件元信息列表（结构见 21.C.2） |

> 不返回用户密码、Token 或完整用户表字段。

---

## 21.B 取证收集模块 (sc_qzsj)

提供三类取证（宣传 / 办理 / 违规）的提交、本人列表、本人详情、更新与删除（物理删除，不可恢复）。接口**强制鉴权**，并校验 `qzsj` 应用授权（见 2.1.1）。

- **类型 (`type`)**:
  | 值 | 含义 | 必填字段 |
  | :--- | :--- | :--- |
  | `propaganda` | 宣传取证 | `category`、`location`、`collected_at`、1–5 个图片 |
  | `handling` | 办理取证 | `reported_from`、`report_type`、`appeal_number`、`report_problem`、`evidence_point`、`collected_at`、1–5 个图片/视频 |
  | `violation` | 违规取证 | 同 `handling`，但 `related_clause` 不适用 |
- **字段归一**: 与所选 `type` 无关的字段一律存空值（`NULL`），切换类型前的隐藏字段不会进入最终业务数据。
- **附件限制**（三种类型均需 1–5 个）:
  - 宣传取证：仅图片，每张 ≤10 MiB，禁止视频与文档
  - 办理 / 违规取证：图片（每张 ≤10 MiB）或视频（每个 ≤500 MiB），禁止普通文档
- **加密**: 同 21 章，POST/PUT 参与全局 AES 加密。

### 21.B.1 创建取证记录

- **URL**: `/sc_qzsj/`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>` + `qzsj` 应用授权
- **必填请求头**: `X-Idempotency-Key: <本次提交UUID>`
- **状态码**: `201` 首次创建 / `200` 幂等重放
- **明文请求体（宣传取证）**:
```json
{
  "type": "propaganda",
  "collected_at": "2026-10-28 11:30",
  "category": "号卡",
  "location": "某网点现场宣传位置及简要说明",
  "feedback": "",
  "attachments": [{"file_id": "3f2b9c...uuid"}]
}
```
- **明文请求体（办理取证）**:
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
  "attachments": [{"file_id": "3f2b9c...uuid"}]
}
```
- **字段约束**:
  | 字段 | 类型 | 约束 |
  | :--- | :--- | :--- |
  | `type` | string | 必填，`propaganda` / `handling` / `violation` |
  | `collected_at` | string/datetime | 必填，入参格式 `YYYY-MM-DD HH:mm`；带时区时统一换算为 `Asia/Shanghai` |
  | `category` | string | 宣传取证必填，≤32 字符（预设值可自定义文本） |
  | `location` | string | 宣传取证必填，≤100 字符 |
  | `feedback` | string | 选填，≤1000 字符（页面无输入框，可为空） |
  | `reported_from` | string | 办理/违规必填，仅 `DX` / `LT`（服务端自动转大写） |
  | `report_type` | string | 办理/违规必填，≤32 字符，支持预设与自定义 |
  | `appeal_number` | string | 办理/违规必填，≤32 字符，按字符串保存 |
  | `report_problem` | string | 办理/违规必填，≤500 字符 |
  | `evidence_point` | string | 办理/违规必填，≤500 字符 |
  | `related_clause` | string | 办理取证选填，≤4000 字符，中文分号连接；违规取证置空 |
  | `attachments` | array | 必填 1–5 个 `{file_id}` |
- **响应**: `ScQzsj`（见 21.B.6）
- **错误码**: 同 21.1，另有
  | 状态码 | error_code | 说明 |
  | :--- | :--- | :--- |
  | 422 | `INVALID_ATTACHMENT_COUNT` | 附件数量不在 1–5 |
  | 422 | `INVALID_ATTACHMENT_TYPE` | 宣传取证混入视频/文档，或办理/违规含文档 |
  | 422 | `DOCUMENT_NOT_ALLOWED` | 取证模块禁止普通文档 |

### 21.B.2 获取本人取证列表

- **URL**: `/sc_qzsj/`
- **Method**: `GET`
- **参数**:
  - `page`: 页码（默认 `1`）
  - `page_size`: 每页条数（默认 `20`，范围 `1~100`）
  - `keyword`: 关键词（可选），模糊匹配 `location`、`report_problem`、`evidence_point`、`category`、`report_type`
  - `status`: `submitted` / `reviewed`
  - `type`: `propaganda` / `handling` / `violation`
  - `start_at` / `end_at`: 按提交时间过滤（含边界）
- **排序**: `submitted_at DESC, id DESC`
- **响应**:
```json
{
  "total": 1,
  "rows": [
    {
      "id": 7,
      "receipt_no": "sc_qzsj_2026102811300042",
      "type": "handling",
      "collected_at": "2026-10-28 11:30",
      "location": null,
      "reported_from": "LT",
      "report_type": "资费",
      "status": "submitted",
      "branch_name": "遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心",
      "submitted_at": "2026-10-28 11:31:05",
      "attachment_count": 2
    }
  ],
  "page": 1,
  "page_size": 20
}
```

### 21.B.3 获取本人取证详情

- **URL**: `/sc_qzsj/{record_id}`
- **Method**: `GET`
- **响应**: `ScQzsj`（含完整业务字段与附件元信息）
- **错误码**: `404` `REPORT_NOT_FOUND`

### 21.B.4 更新本人取证记录

- **URL**: `/sc_qzsj/{record_id}`
- **Method**: `PUT`
- **描述**: 仅更新传入字段；按记录当前 `type` 过滤无关字段（宣传取证忽略举报类字段，办理/违规忽略宣传类字段，违规取证忽略 `related_clause`）
- **限制**: 已审查记录不可修改
- **错误码**: `404` `REPORT_NOT_FOUND`；`409` `REPORT_LOCKED`

### 21.B.5 删除本人取证记录（物理删除）

- **URL**: `/sc_qzsj/{record_id}`
- **Method**: `DELETE`
- **描述**: **物理删除**记录（`DELETE` 行，不可恢复），**同时回收其绑定附件**：附件 `status` 置 `deleted`、写 `deleted_at`、删除 `sc_collection_file_bind` 绑定行，三者与记录删除**在同一事务**内完成；事务提交后再删除磁盘文件（含视频）。物理文件删除失败仅记录日志，不回滚已经成功的业务删除。
- **工单编号**: 由 `sc_collection_receipt_seq` 独立计数，删除记录**不会**导致工单编号复用。
- **响应**: `{ "id": 7, "deleted": true }`
- **错误码**: `404` `REPORT_NOT_FOUND`；`409` `REPORT_LOCKED`

### 21.B.6 数据模型 (ScQzsj)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | int | 主键 ID（只读） |
| `receipt_no` | string | 工单编号 `sc_qzsj_YYYYMMDDHHmmssNN`，数据库唯一 |
| `type` | string | `propaganda` / `handling` / `violation` |
| `status` | string | `submitted` / `reviewed` |
| `collected_at` | datetime | 取证时间，返回 `YYYY-MM-DD HH:mm` |
| `submitted_at` | datetime | 提交时间，返回 `YYYY-MM-DD HH:mm:ss` |
| `category` | string | 宣传类别（仅宣传取证） |
| `location` | string | 取证地点（宣传取证必填） |
| `feedback` | string | 现场反馈（可选） |
| `reported_from` | string | 举报来源 `DX` / `LT`（办理/违规） |
| `report_type` | string | 举报类型（办理/违规） |
| `appeal_number` | string | 申诉号码（办理/违规） |
| `report_problem` | string | 举报问题说明（办理/违规） |
| `evidence_point` | string | 凭证定位要点（办理/违规） |
| `related_clause` | string | 相关条例原文（仅办理取证） |
| `created_by` | int | 提交人用户 ID |
| `created_by_name` | string | 提交人姓名快照 |
| `branch_name` | string | **所属部门** — 提交人所属 4 级部门树全路径，服务端按提交人手机号自动填充（如 `遂宁分公司 / 蓬溪分公司 / 市场部 / 三凤服务中心`），客户端不可指定 |
| `reviewed_by_name` | string | 审查人姓名快照 |
| `reviewed_at` | datetime | 审查时间 |
| `review_remark` | string | 审查备注 |
| `attachments` | array | 附件元信息列表 |

---

## 21.C 收集附件与审查管理 (sc_collection)

蓝军收集与取证收集共用的附件与管理端接口。管理与审查接口要求 `user_type != "00"`（管理端身份），普通用户返回 `403`。

### 21.C.0 附件访问与签名机制

- **不透明 ID**: 对外只暴露 `file_id`（UUID），真实 `storage_key` 仅存数据库，不对外返回磁盘路径。
- **访问方式**:
  1. **短期签名链接**（推荐给 `<img>` / `<video>`）：`preview_url` 携带 `?exp=<时间戳>&sig=<HMAC>`，默认有效期 600 秒，到期需重新获取元信息刷新。
  2. **Bearer 鉴权**：`GET /sc_collection/files/{file_id}/content` 携带 `Authorization`，适用 `wx.downloadFile`。
- **签名密钥**: 由后端 `SECRET_KEY` 派生（HMAC-SHA256），不随响应下发。
- **鉴权豁免**: `/sc_collection/files/*` 绕过 `AuthGuardMiddleware`，由端点内部校验签名或 Bearer Token，避免 `<img>`/`<video>` 无法带请求头的问题。
- **可读范围**: 上传者本人、管理员、记录归属人（附件绑定记录且记录属于当前用户）。

**磁盘存储布局**（文件直接落在对应模块目录下，按类型分子目录）:

```text
/opt/yunshuoa/xcx_data/sc/
├── ljsj/                 蓝军收集
│   ├── img/              图片（jpg/png/gif/webp/bmp/tiff）
│   └── file/             文档（pdf/doc/docx/xls/xlsx/ppt/pptx/txt/csv/zip/rar/7z）
└── qzsj/                 取证收集
    ├── img/              图片
    └── video/            视频（mp4/mov/avi/webm/mkv/mpg/3gp）
```

- 文件名规则：`{UUID hex}{扩展名}`，如 `xcx_data/sc/ljsj/img/3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8.jpg`
- 数据库 `sc_collection_file.storage_key` **只存相对路径**（形如 `ljsj/img/<uuid>.jpg`、`qzsj/video/<uuid>.mp4`），不含根目录，也绝不对外返回
- 读取时由 `UPLOAD_ROOT + storage_key` 还原绝对路径；更换服务器只需迁移 `xcx_data/sc/` 并保持相对路径不变
- 启动时自动创建上述 6 个目录；目录不存在不阻断服务启动，首次上传时按需重建

### 21.C.1 上传附件

- **URL**: `/sc_collection/files/upload`
- **Method**: `POST`
- **鉴权**: `Authorization: Bearer <token>`（按 `category` 推导应用权限）
- **请求体**: `multipart/form-data`（**不参与** JSON 加密）
  | 字段 | 必填 | 说明 |
  | :--- | :--- | :--- |
  | `file` | 是 | 文件本体（流式落盘，同时限制实际读取字节数） |
  | `category` | 是 | `intel`（蓝军）/ `evidence`（取证） |
  | `name` | 否 | 展示文件名，服务端去除路径成分并截断至 200 字符 |
  | `evidence_type` | 取证必填 | `propaganda` / `handling` / `violation`，用于尽早拒绝宣传取证视频 |
- **类型与限额**:
  | 分类 | 允许类型 | 单文件上限 |
  | :--- | :--- | :--- |
  | 蓝军 `intel` | 图片（jpg/png/gif/webp/bmp/tiff）、文档（pdf/doc/docx/xls/xlsx/ppt/pptx/txt/csv/zip/rar/7z） | 图片 10 MiB / 文档 20 MiB，**禁止视频** |
  | 取证 `evidence` + `propaganda` | 仅图片 | 10 MiB |
  | 取证 `evidence` + `handling` / `violation` | 图片、视频（mp4/mov/avi/webm/mkv/mpg/3gp） | 图片 10 MiB / 视频 500 MiB |
- **安全**: MIME 白名单 + 扩展名回退 + 文件头魔数校验（防伪造），超限立即删除临时文件
- **响应**:
```json
{
  "file_id": "3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8",
  "name": "现场凭证.jpg",
  "size": 123456,
  "type": "image",
  "category": "evidence",
  "uploaded_at": "2026-10-28 11:30:00",
  "url": "/sc_collection/files/3f2b9c8e4d5a4f0ab1c2d3e4f5a6b7c8/content",
  "preview_url": "/sc_collection/files/3f2b9c8e.../content?exp=1793000000&sig=...",
  "expires_at": "2026-10-28 11:40:00"
}
```
- **错误码**:
  | 状态码 | error_code | 说明 |
  | :--- | :--- | :--- |
  | 403 | `APP_PERMISSION_DENIED` / `APP_NOT_REGISTERED` | 无对应应用权限 |
  | 413 | `FILE_TOO_LARGE` | 超过该类型上限 |
  | 415 | `UNSUPPORTED_FILE_TYPE` / `FILE_TYPE_MISMATCH` / `VIDEO_NOT_ALLOWED` / `DOCUMENT_NOT_ALLOWED` | 格式不支持 / 内容与声明不符 / 该分类禁止视频或文档 |
  | 422 | `INVALID_CATEGORY` / `INVALID_EVIDENCE_TYPE` / `EMPTY_FILE` | `category` 非法 / 取证缺 `evidence_type` / 文件为空 |

### 21.C.2 获取附件元信息

- **URL**: `/sc_collection/files/{file_id}`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 返回规范化元信息，并**重新签发**短期 `preview_url`（用于刷新过期链接）
- **响应**: 结构同 21.C.1 的上传响应（该接口返回 `FileMetaOut`）
- **错误码**: `404` `FILE_NOT_FOUND`（不存在、已删除或不在可读范围）

### 21.C.3 访问附件内容

- **URL**: `/sc_collection/files/{file_id}/content`
- **Method**: `GET`
- **鉴权**: **短期签名** 或 **Bearer Token**（二者满足其一）
- **参数**:
  - `exp`: 签名到期时间戳（Unix 秒，签名方式必传）
  - `sig`: HMAC-SHA256 签名（签名方式必传）
- **响应**: 文件二进制流，`Content-Type` 为上传时记录的 MIME，`Cache-Control: private, max-age=300`
- **说明**:
  - 签名过期或校验失败时回退到 Bearer 鉴权；无有效登录态返回 `401`
  - 已绑定附件按记录读取范围授权；未绑定附件仅上传者本人可读
- **错误码**: `401` `NOT_AUTHENTICATED`；`404` `FILE_NOT_FOUND`

### 21.C.4 删除未绑定附件

- **URL**: `/sc_collection/files/{file_id}`
- **Method**: `DELETE`
- **鉴权**: `Authorization: Bearer <token>`
- **描述**: 仅**上传者本人**可删除**未绑定**附件；已绑定附件必须走业务删除流程
- **响应**:
```json
{ "id": 31, "deleted": true }
```
- **错误码**:
  | 状态码 | error_code | 说明 |
  | :--- | :--- | :--- |
  | 403 | `FILE_ACCESS_DENIED` | 非本人上传 |
  | 422 | `FILE_ALREADY_BOUND` | 附件已绑定记录 |
  | 404 | `FILE_NOT_FOUND` | 附件不存在或已删除 |

### 21.C.5 管理端列表

- **URL**: `/sc_collection/admin/reports`
- **Method**: `GET`
- **鉴权**: `Authorization: Bearer <token>` + 管理端身份（`user_type != "00"`）
- **参数**:
  - `module`（**必传**）: `ljsj` / `qzsj`
  - `page`（默认 `1`）、`page_size`（默认 `20`，`1~100`）
  - `keyword`: 蓝军匹配 `info_name`/`info_brief`；取证匹配 `location`/`report_problem`/`evidence_point`/`report_type`/`category`
  - `status`: `submitted` / `reviewed`
  - `type`: 取证类型（仅 `module=qzsj` 生效）
  - `start_at` / `end_at`: 按提交时间过滤（含边界）
- **响应**:
```json
{
  "total": 1,
  "rows": [
    {
      "id": 7,
      "module": "qzsj",
      "receipt_no": "sc_qzsj_2026102811300042",
      "status": "submitted",
      "type": "handling",
      "submitted_at": "2026-10-28 11:31:05",
      "submitted_by": "张三",
      "submitted_by_phone": "13800000000",
      "summary": "凭证定位要点",
      "attachment_count": 2
    }
  ],
  "page": 1,
  "page_size": 20
}
```
- **说明**: `total` 与 `rows` 使用同一权限范围与筛选条件
- **错误码**: `403` `ADMIN_PERMISSION_DENIED`；`422` `INVALID_MODULE` / `INVALID_STATUS` / `INVALID_TYPE` / `INVALID_DATETIME`

### 21.C.6 管理端详情

- **URL**: `/sc_collection/admin/reports/{module}/{record_id}`
- **Method**: `GET`
- **鉴权**: 管理端身份
- **描述**: 按路径中的 `module` 选择业务仓储，再校验记录；返回结构分别为 `ScLjsj` 或 `ScQzsj`
- **错误码**: `403` `ADMIN_PERMISSION_DENIED`；`404` `REPORT_NOT_FOUND`；`422` `INVALID_MODULE`

### 21.C.7 审查记录

- **URL**: `/sc_collection/admin/reports/{module}/{record_id}/review`
- **Method**: `POST`
- **鉴权**: 管理端身份
- **请求体**:
```json
{ "remark": "审查备注，可为空" }
```
- **字段约束**: `remark` ≤1000 字符；审查人由服务端从 Token 推断，**不接受客户端指定**
- **行为**:
  - 写入 `status='reviewed'`、`reviewed_by`、`reviewed_by_name`、`reviewed_at`、`review_remark`
  - **重复审查幂等**: 已审查记录再次调用返回当前结果，不覆盖原审查时间/备注，也不重复产生审查事件
- **响应**:
```json
{
  "id": 7,
  "module": "qzsj",
  "status": "reviewed",
  "reviewed_by_name": "管理员",
  "reviewed_at": "2026-10-28 15:20:11",
  "review_remark": "通过"
}
```
- **错误码**: `403` `ADMIN_PERMISSION_DENIED`；`404` `REPORT_NOT_FOUND`

### 21.C.8 管理端删除记录

- **URL**: `/sc_collection/admin/reports/{module}/{record_id}`
- **Method**: `DELETE`
- **鉴权**: 管理端身份
- **描述**: **物理删除**记录（`DELETE` 行，不可恢复），**同时回收该记录的绑定附件**：
  1. 附件 `sc_collection_file.status` 置 `deleted`、写 `deleted_at`；
  2. 删除 `sc_collection_file_bind` 绑定行；
  3. 以上两步与记录删除在**同一事务**内完成，事务提交后再删除磁盘文件。

  物理文件删除失败只记录日志，不回滚已成功的业务删除（数据库状态优先，避免"文件还在但记录已删"的脏数据被再次引用）。
- **工单编号**: 由 `sc_collection_receipt_seq` 独立计数，删除记录**不会**导致工单编号复用。
- **响应**:
```json
{ "id": 7, "deleted": true }
```
- **错误码**: `403` `ADMIN_PERMISSION_DENIED`；`404` `REPORT_NOT_FOUND`

### 21.C.9 相关数据表

| 表名 | 说明 |
| :--- | :--- |
| `sc_ljsj` | 蓝军收集主表 |
| `sc_qzsj` | 取证收集主表（三类共用，按 `type` 区分） |
| `sc_collection_file` | 附件索引（`file_id`、`storage_key` 存相对路径如 `ljsj/img/<uuid>.jpg`、`uploaded_by`、`status`、`expires_at`、`deleted_at`） |
| `sc_collection_file_bind` | 记录-附件绑定，`file_id` 唯一约束保证同一附件只绑定一条记录 |
| `sc_collection_idempotency` | 幂等登记，`(user_id, module, idem_key)` 唯一，保存请求摘要与结果 |
| `sc_collection_receipt_seq` | 工单编号原子计数器，主键 `(prefix, biz_date)` + 行锁保证多进程唯一 |

- **工单编号规则**: 蓝军 `sc_lgsj_YYYYMMDDHHmmssNN`、取证 `sc_qzsj_YYYYMMDDHHmmssNN`。时间取服务端北京时间（24 小时制，精确到秒），`NN` 为 `00`–`99` 两位随机数字；撞号时更换尾号重试。同一次提交重试沿用原编号，历史记录保留旧编号。
- **索引**: `sc_ljsj` / `sc_qzsj` 均有 `(created_by, submitted_at, id)`；取证另有 `(type, submitted_at, id)`。
- **删除语义**: `sc_ljsj` / `sc_qzsj` 记录为**物理删除**（`DELETE` 行），不可恢复；两表的 `deleted_at` 列保留在表结构中但删除时不再写入，恒为 `NULL`。查询中的 `deleted_at IS NULL` 过滤保留（无害）。所有业务查询默认仅返回现存记录。
- **附件回收路径（两条）**:
  1. **随记录删除**：记录被物理删除时，其全部绑定附件在同一事务内置 `status='deleted'` 并解绑，提交后删除磁盘文件。管理端删除（21.C.8）、本人删除（21.5 / 21.B.5）行为一致。
  2. **过期未绑定清理**：上传后 24 小时（`SC_COLLECTION_UNBOUND_EXPIRE_HOURS`）仍未绑定到任何记录的附件，由后台任务 `cleanup_expired_unbound_files` 清理（状态置 `deleted` + 删除文件）。
- **`status` 取值**: `unbound`（已上传未绑定）/ `bound`（已绑定记录）/ `deleted`（已回收，`deleted_at` 非空）。`deleted` 附件不再可读，也不再参与任何查询。

### 21.C.10 统一错误响应

业务异常返回真实 HTTP 状态码，响应体包含稳定的 `error_code` 便于前端分类处理：

```json
{
  "detail": "无蓝军收集访问权限",
  "error_code": "APP_PERMISSION_DENIED"
}
```

| HTTP | 语义 |
| :--- | :--- |
| 200 / 201 | 查询成功 / 首次创建成功（幂等重放返回 200） |
| 401 | 未登录、Token 无效或过期 |
| 403 | 身份有效但应用或操作权限不足（**不应清除登录态**） |
| 404 | 记录/附件不存在或不在可访问范围 |
| 409 | 幂等键重复但正文不同、或记录已审查不可变更 |
| 413 / 415 | 文件超限 / 文件格式不支持 |
| 422 | 字段、枚举、附件业务规则校验失败 |
| 500 | 内部错误（不回传磁盘路径、SQL 或密钥） |

**error_code 一览**:

| 分类 | error_code |
| :--- | :--- |
| 权限 | `NOT_AUTHENTICATED`、`APP_PERMISSION_DENIED`、`APP_NOT_REGISTERED`、`ADMIN_PERMISSION_DENIED`、`FILE_ACCESS_DENIED` |
| 参数 | `INVALID_MODULE`、`INVALID_STATUS`、`INVALID_TYPE`、`INVALID_DATETIME`、`INVALID_CATEGORY`、`INVALID_EVIDENCE_TYPE` |
| 幂等 | `IDEMPOTENCY_KEY_REQUIRED`、`IDEMPOTENCY_KEY_INVALID`、`IDEMPOTENCY_PAYLOAD_MISMATCH`、`IDEMPOTENCY_IN_PROGRESS` |
| 附件 | `FILE_NOT_FOUND`、`FILE_ALREADY_BOUND`、`FILE_NOT_OWNED`、`FILE_CATEGORY_MISMATCH`、`FILE_STATUS_INVALID`、`FILE_TOO_LARGE`、`FILE_TYPE_MISMATCH`、`FILE_SAVE_FAILED`、`EMPTY_FILE`、`UNSUPPORTED_FILE_TYPE`、`VIDEO_NOT_ALLOWED`、`DOCUMENT_NOT_ALLOWED` |
| 附件规则 | `TOO_MANY_ATTACHMENTS`、`TOO_MANY_IMAGES`、`TOO_MANY_DOCUMENTS`、`INVALID_ATTACHMENT_COUNT`、`INVALID_ATTACHMENT_TYPE`、`DUPLICATED_FILE_ID` |
| 记录 | `REPORT_NOT_FOUND`、`REPORT_LOCKED`、`REPORT_DELETED`、`CREATE_FAILED`、`RECEIPT_CONFLICT` |

### 21.C.11 环境变量

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `SC_COLLECTION_UPLOAD_DIR` | `/opt/yunshuoa/xcx_data/sc` | 附件落盘根目录（下设 `ljsj/img`、`ljsj/file`、`qzsj/img`、`qzsj/video`） |
| `SC_COLLECTION_PREVIEW_TTL` | `600` | 短期签名链接有效期（秒） |
| `SC_COLLECTION_UNBOUND_EXPIRE_HOURS` | `24` | 未绑定附件过期小时数 |
| `SC_COLLECTION_CLEANUP_INTERVAL_SECONDS` | `3600` | 过期未绑定附件清理间隔（秒，最小 300） |
| `SC_COLLECTION_PUBLIC_API_BASE` | 空 | 签名链接的绝对域名前缀，如 `https://www.example.com/api` |

### 21.C.12 小程序对接流程

```text
1. POST /sc_collection/files/upload         (category=intel 或 evidence, 取证另带 evidence_type)
   ← { file_id, preview_url, ... }
2. 提交时只携带 file_id：
   POST /sc_ljsj/  或  POST /sc_qzsj/      (Header: X-Idempotency-Key)
   ← { id, receipt_no, status, submitted_at, attachments }
3. 上传失败不提交；提交失败可用同一幂等键重试
4. 图片/视频预览使用 preview_url；文档用 wx.downloadFile 携带 Bearer 下载后预览
5. 移除未提交的附件：DELETE /sc_collection/files/{file_id}
6. 提交成功后通过 GET /sc_ljsj/?page=1 或 GET /sc_qzsj/?page=1 确认记录
```

- **幂等键建议**: 同一表单的一次提交生成一个 UUID 并保存在页面状态中，重试时复用；重新编辑表单后应生成新 key。
- **403 与 401 区分**: 403 表示无应用/操作权限，前端应提示"无权限"而**不要清除 Token**；401 才走刷新或重新登录流程。
- **加密**: 上传为原始 multipart（不套 `payload`），响应仍可能被中间件加密；文件内容接口返回二进制，不套 AES JSON。
