# 项目接口调用功能说明

本项目中的接口请求统一封装在 `utils/network/request.js` 中，通过调用 `request` / `uploadFile` 函数实现。以下是各功能模块中涉及的接口调用及其用途说明：


## 1. 用户认证与管理 (User Authentication & Management)

主要涉及用户登录、登出以及个人基本信息的获取与维护。

- **手机号登录**

  - **接口**: `POST /auth/phone/login`
  - **位置**: [login/index.js](pages/login/index.js)
  - **说明**: 用户输入手机号和密码进行登录，成功后获取并存储 `token`。

- **微信登录**

  - **接口**: `POST /auth/wechat/login`
  - **位置**: [login/index.js](pages/login/index.js)
  - **说明**: 通过微信 `wx.login` 获取 `code`，实现一键登录。

- **发送验证码**

  - **接口**: `POST /auth/send-code`
  - **位置**: [login/index.js](pages/login/index.js)
  - **说明**: 向指定手机号发送验证码。前端已优化交互逻辑：点击即刻开始倒计时，无需等待网络响应，提升交互流畅度。

- **获取当前用户信息**

  - **接口**: `GET /auth/me`
  - **位置**: [auth.js](utils/session/auth.js)
  - **说明**: 获取当前已登录用户的详细资料（如昵称、头像、角色等），用于初始化页面数据。

- **退出登录**

  - **接口**: `POST /auth/logout`
  - **位置**: [auth.js](utils/session/auth.js)
  - **说明**: 通知后端销毁当前会话，前端同时清理 `token` 和用户信息缓存。

- **更新用户信息**

  - **接口**: `PUT /auth/update`
  - **位置**: [login/index.js](pages/login/index.js)
  - **说明**: 登录成功后实时同步 `login_date`（登录时间）到数据库。

- **身份存活检测 (Ping)**
  - **接口**: `GET /auth/ping`
  - **位置**: [app.js](app.js)
  - **说明**: 配合心跳机制（Heartbeat Guard），定期探测 Token 是否有效。

---

## 2. 个人名片 (Business Card)

用户在个人中心查看和修改自己的名片信息。

- **更新名片信息**
  - **接口**: `PUT /auth/update`
  - **位置**: [my-card/index.js](pages/my/my-card/index.js)
  - **说明**: 用户修改昵称、部门、邮箱等信息后，将更新同步至后端数据库。

---

## 3. 酬金查询 (Remuneration Query)

展示各类业务酬金的明细数据。

- **获取记录总数**

  - **接口**: `GET /remunerations/count`
  - **位置**: [remuneration/index.js](pages/remuneration/index.js)
  - **说明**: 根据用户选择的表格类型（宽带、家庭市场、号卡）及筛选条件（区县、工号等），查询符合条件的记录总数。

- **获取酬金列表数据**
  - **接口**: `GET /remunerations/`
  - **位置**: [remuneration/index.js](pages/remuneration/index.js)
  - **说明**: 分页获取酬金明细数据，支持多维度筛选。

---

## 4. AI 智能助手 (AI Assistant)

集成在页面或导航栏中的 AI 聊天功能。

- **流式对话**
  - **接口**: `POST /ai/chat/stream`
  - **位置**: [chat/index.js](pages/chat/index.js) / [nav-bar/index.js](components/nav-bar/index.js)
  - **说明**: 发送用户消息并以流式（Chunked）方式接收 AI 的 Markdown 格式回复。

---

## 5. 办公终端维护 (BGWH)

办公终端维护申请的提交、查询与故障多媒体上传。

- **维护记录列表**
  - **接口**: `GET /bgwh/`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: 获取当前登录用户的维护记录列表（按 ID 倒序）。

- **维护记录详情**
  - **接口**: `GET /bgwh/{row_id}`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: 获取单条维护记录详情，仅限本人记录。

- **新增维护记录**
  - **接口**: `POST /bgwh/`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: 提交维护申请，`user_id` 由后端自动填写。

- **修改维护记录**
  - **接口**: `PUT /bgwh/{row_id}`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: 更新本人记录的指定字段。

- **删除维护记录**
  - **接口**: `DELETE /bgwh/{row_id}`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: 删除本人维护记录。

- **上传故障图片**
  - **接口**: `POST /bgwh/upload/image`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: `multipart/form-data` 上传图片，响应返回图片 URL。

- **上传故障视频**
  - **接口**: `POST /bgwh/upload/video`
  - **位置**: [BGWH/index.js](pages/home/BGWH/index.js)
  - **说明**: `multipart/form-data` 上传视频，响应返回视频 URL。

- **静态资源访问**
  - **接口**: `GET /data/bgwh/imgs/{filename}` / `GET /data/bgwh/video/{filename}`
  - **说明**: 图片/视频无需 Token，直接通过 URL 访问。

---

## 6. 安全与会话控制 (Security & Session Control)

项目实现了全局的请求拦截与身份校验机制，确保用户会话的实时安全性。

- **401 全局拦截**

  - **位置**: [request.js](utils/network/request.js)
  - **说明**: 所有接口请求均经过统一拦截器。若后端返回 `401 Unauthorized`（通常由于管理员强制下线或 Token 过期），前端将立即执行以下操作：
    1. 清除本地存储的 `token` 和 `userInfo`。
    2. 停止心跳检测计时器。
    3. 弹出对话框提醒用户。
    4. 自动重定向（reLaunch）至登录页面。

- **心跳卫士 (Heartbeat Guard)**

  - **位置**: [app.js](app.js) / [login/index.js](pages/login/index.js)
  - **说明**:
    - 用户登录成功后，后台会自动启动一个每 30 秒执行一次的心跳计时器（已优化以减轻服务器压力）。
    - 心跳通过调用 `/auth/ping` 接口主动探测 Token 状态。
    - 当小程序从后台切回前台（`onShow`）时，会自动检查并恢复心跳，切后台（`onHide`）时自动停止。

- **全文加解密传输 (Full-Payload Encryption)**

  - 实现位于 `utils/network/request.js` 和 `utils/session/sessionCrypto.js`。
  - 登录类接口和刷新使用 `X-Encryption-Mode: none`，在 HTTPS 上交换 JSON。刷新请求不携带 `Authorization`。
  - 已登录的业务请求使用 `X-Encryption-Mode: cbc-hmac`。AES-256-CBC 和 HMAC-SHA256 的密钥由登录或刷新下发的会话密钥派生。
  - GET 参数放在 `?payload=xxx` 中，JSON 请求体使用 `{ payload: "xxx" }`。响应中的 `payload` 通过 HMAC 校验后解密为业务对象。

- **敏感数据脱敏 (Data Masking)**

  - **位置**: [my/index.js](pages/my/index.js)
  - **说明**: UI 层面自动识别手机号等敏感格式，并进行掩码处理（如 `183****2296`），防止视觉泄露。

- **环境感知日志管理 (Environment-Aware Logging)**

  - **位置**: [request.js](utils/network/request.js)
  - **说明**: 自动识别小程序环境。在**正式版（Release）**中强制禁用 `console.log` 的请求/响应详情打印，防止调试台泄露敏感信息。

- **记住登录与自动失效 (Remember Me & Auto-Expiry)**
  - **位置**: [auth.js](utils/session/auth.js) / [login/index.js](pages/login/index.js) / [app.js](app.js)
  - **说明**:
    - 登录页提供“记住密码 (5天免登录)”选项。
    - 选中后，系统会记录登录时间戳。
    - 每次启动小程序（`onLaunch`）或进入登录页（`onLoad`）时，会自动校验时间戳。
    - 若超过 5 天，系统将自动清除登录态并要求重新登录，确保账号安全性。
