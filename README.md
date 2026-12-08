# YunShuOA

> 云枢捷联 OA —— 基于微信小程序原生框架与 TDesign 的企业办公协同小程序前端。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![WeChat MiniProgram](https://img.shields.io/badge/WeChat-MiniProgram-07c160.svg)](https://developers.weixin.qq.com/miniprogram/dev/framework/)
[![TDesign](https://img.shields.io/badge/UI-TDesign-0052d9.svg)](https://tdesign.tencent.com/miniprogram/overview)

YunShuOA 是一套面向企业办公、市场经营、集客支撑、云网运维和工单协同的微信小程序端工程。项目使用微信小程序原生框架开发，集成 TDesign 微信小程序组件库，并通过统一请求层对接后端 REST API。

本仓库主要包含小程序前端代码、静态资源、工具封装、页面级测试脚本和接口说明。后端接口参考 `openapi.json`、`POST.md` 以及各页面中的 `utils/network/request.js` 调用。

> **开源说明**：本仓库为脱敏后的公开版本。AppID、公众号 ID、后端域名、备案号、示例手机号、本机绝对路径与公司/个人署名均已替换为占位内容，详见 [敏感信息与占位清单](#敏感信息与占位清单)。运行前请按下文说明替换为你自己的配置。

## 当前技术栈

- 小程序框架：微信小程序原生 `WXML / WXSS / JavaScript`
- UI 组件：`tdesign-miniprogram`
- 图表：`@qiun/ucharts`
- 加密与签名：`crypto-js`、`jsencrypt`
- 代码质量：ESLint、Prettier
- 主要运行入口：`app.js`
- 路由与分包配置：`app.json`
- 请求封装：`utils/network/request.js`
- 登录态封装：`utils/session/auth.js`

## 核心能力

### 1. 首页与办公入口

位置：`pages/home/index`

- 首页 Bento Grid 办公入口。
- 通知公告滚动列表、紧急公告弹窗、公告列表和公告详情。
- 隐患整治实时分析入口：`pages/home/yhzz_data/index`，数据来源为 YHZZ 隐患整治接口。
- 办公终端维护申请入口：`pages/home/BGWH/index`。

### 2. 应用中心

位置：`pages/app/index`

应用中心由后端 `/apps/list` 驱动，按分类展示应用矩阵。

- 分类：市场、集客、云网、网络。
- 基于后端 `authorized` 字段控制入口访问。
- 对后端返回的页面路径做合法路由校验，避免跳转未注册页面。
- 支持应用搜索、常用应用和统一的本地图标。
- 后端不可用时会使用本地兜底应用列表，但默认未授权。

典型后端数据结构：

```json
{
  "categories": [{ "id": "0", "name": "市场", "icon": "..." }],
  "appsByCategory": {
    "0": [
      {
        "id": "qjgl",
        "name": "弃降管理",
        "icon": "...",
        "authorized": true,
        "path": "/pages/app/sc/QJGL/index"
      }
    ]
  }
}
```

### 3. 市场侧应用

#### 触客蓄水

位置：`pages/app/sc/CKXS/index`

- 商机录入、商机工单管理双 Tab。
- 支持关键人信息、号码归属、套餐、客户意向、预约时间等表单字段。
- 支持 APP 截图和问查算比单上传。
- 支持工单列表、分页、搜索、状态筛选、详情、编辑和删除。
- 支持受保护文件下载预览。
- 支持从工单中心携带隐藏 `wifi_data_id` 进入表单，提交时一并带给后端。

主要接口：

- `GET /sc_ckxs/`
- `POST /sc_ckxs/`
- `PUT /sc_ckxs/{id}`
- `DELETE /sc_ckxs/{id}`
- `POST /sc_ckxs/upload/app_imgs`
- `POST /sc_ckxs/upload/inquiry_comparison`

#### 弃降管理

位置：`pages/app/sc/QJGL/index`

- 弃降报备、弃降工单管理双 Tab。
- 支持本网/异网号码、异网归属、客户姓名、身份证、住址、性别、客户意向等字段。
- 支持身份证图片 OCR 识别。
- 支持现场图片上传、列表分页、搜索、状态筛选、详情、编辑和删除。
- 支持从工单中心携带隐藏 `wifi_data_id`。

主要接口：

- `GET /sc_qjgl/`
- `POST /sc_qjgl/`
- `PUT /sc_qjgl/{id}`
- `DELETE /sc_qjgl/{id}`
- `POST /sc_qjgl/upload/image`
- `POST /sc_qjgl/upload/video`
- `POST /sc_qjgl/idcard/recognize`

#### 数字化酬金

位置：`pages/remuneration/index`

- 支持宽带发展酬金、家庭市场价值提升、号卡酬金发展等业务看板。
- 支持分公司、工号、服务号码等筛选。
- 支持分页和下拉刷新。

主要接口：

- `GET /remunerations/count`
- `GET /remunerations/`

### 4. 集客侧应用

#### DICT 支撑填报

位置：`pages/app/jk/DICT/index`

- DICT 支撑需求录入。
- 支持表单、上传、时间选择和后端提交。

#### DICT 接单广场

位置：

- `pages/app/yw/DICT/DICT_store/index`
- `pages/app/yw/DICT/DICT_store_detail/index`

能力：

- 支撑工单列表、筛选和详情处理。
- 使用 Excel 风格表格组件展示工单。
- 支持服务评分展示和工单状态更新。

#### 商机蓄水

位置：

- `pages/app/jk/SJXS/index`
- `pages/app/jk/SJXS/SJLB/index`
- `pages/app/jk/SJXS/SJTB/index`

能力：

- 商机列表、商机填报、定位选点、照片打卡。
- 拆分了 `utils/base.js`、`utils/form.js`、`utils/location.js`、`utils/opportunity.js`、`utils/photoCheckin.js`、`utils/validation.js` 等页面内工具。

#### 全市集团单位业务信息

位置：`pages/app/jk/QSJTDWYWXX/index`

- 集团单位业务信息查询与展示。

#### 存量运营

位置：

- `pages/app/jk/CLYY/index`
- `pages/app/jk/CLYY/ZXNG/index`
- `pages/app/jk/CLYY/ZXNG/detail/index`

- 专线纳管、续签、存量客户运营相关页面。

### 5. 云网与网络应用

位置：

- `pages/app/network/WLWX/index`
- `pages/app/network/Fault_Inspection/index`
- `pages/app/network/path_plan/index`

能力：

- 网络维修/维护入口。
- 故障巡检、定位、拍照、路径规划等网络侧流程。
- 路径规划页使用地图服务封装和路线模式图标资源。

### 6. 工单中心

位置：`pages/workorder/index`

工单中心是 TabBar 页面，提供三类任务切换：

- 待办工单
- 已办工单
- 退回工单

关键能力：

- 拉取 WiFi 任务并扁平化为点位工单。
- 按作战、作战区、任务状态分组展示。
- 通过 `utils/map/mapServices.js` 根据经纬度解析附近 POI/地标，避免只展示点位编号。
- 查看详情前执行定位校验，进入点位 500 米范围后才允许查看详情。
- CKXS 状态会参与工单分组：`已通过` 进入已办，`已拒绝/已驳回` 进入退回，其余状态留在待办。
- 弃降管理先调用 `POST /sc_qjgl/{id}/resubmit` 重新开放原单，再用返回的 `record_id` 调用 `PUT /sc_qjgl/{record_id}` 保存资料。重新开放后状态为「待管理员审批」。
- 工单跳转 CKXS/QJGL 时通过 query 和短期缓存携带隐藏 `wifi_data_id`。
- 绑定点位的弃降工单提交成功后，会像触客蓄水一样同步更新任务触客进度，追加“已弃降（待审核）”记录；弃降工单本身仍由后端审核并更新最终状态。
- 现场办结、触客蓄水、弃降提交前会按 `wifi_data_id` 跨 `/sc_xcbj/`、`/sc_ckxs/`、`/sc_qjgl/` 分页查重；已完结点位提示“该点位已完结”，其他已占用点位禁止重复创建工单。
- 商机池中的蓄水、弃降记录通过 `POST /sc_xcbj/` 转为现场办结，并按现场办结流程追加“已完成”触客进度；仅在重新读取后端点位状态并确认“已完成/已完结”后，才移除原蓄水/弃降记录并进入已办工单。商机池加载时也会清理后端已完结的残留来源工单，不提供反向恢复操作。
- 已蓄水商机转化时，现场办结的 `customer_name`、`phone_number` 分别优先取蓄水详情的 `contact_name`、`contact_phone`；同时保留隐藏的 `wifi_data_id` 点位关联和 `site_address`。
- 已弃降商机转化时，现场办结的 `customer_name` 取弃降详情的客户姓名，`phone_number` 按 `remote_number + "/" + local_number`（异网号码/本网号码）组合；同时保留隐藏的 `wifi_data_id` 点位关联和 `site_address`。

核心逻辑文件：

- `pages/workorder/index.js`
- `pages/workorder/wifiTasks.js`

### 8. 登录、会话与个人中心

位置：

- `pages/login/index`
- `pages/my/index`
- `pages/my/my-card/index`
- `pages/my/my-workorder/index`
- `pages/my/about/index`
- `pages/my/feedback/index`
- `pages/my/help/index`
- `pages/my/settings/index`
- `pages/my/theme/index`

能力：

- 手机号登录、微信登录、验证码登录/注册相关流程。
- 记住登录：默认 7 天窗口，Token 本地以 `enc:` 包装存储。
- 登录成功后恢复用户信息并启动心跳。
- 个人中心展示用户资料、名片、主题、设置、帮助、反馈等入口。
- 我的名片通过 `/auth/update` 更新资料。

主要接口：

- `POST /auth/phone/login`
- `POST /auth/wechat/login`
- `POST /auth/send-code`
- `POST /auth/challenge`
- `POST /auth/refresh`
- `GET /auth/me`
- `POST /auth/logout`
- `GET /auth/ping`
- `PUT /auth/update`

## 路由与分包

### TabBar 页面

当前 `app.json` 配置了自定义 TabBar：

- `pages/home/index`：首页
- `pages/app/index`：应用
- `pages/workorder/index`：工单
- `pages/my/index`：我的

自定义 TabBar 由两层组成：

- `custom-tab-bar/`：微信自定义 TabBar 包装层。
- `components/tab-bar/`：真实底栏组件，负责切换和主题行为。

Tab 页面进入时需要通过 `getTabBar().setData({ value: "..." })` 保持选中态与页面路由一致。

### 主包页面

- `pages/home/index`
- `pages/app/index`
- `pages/workorder/index`
- `pages/my/index`
- `pages/login/index`
- `pages/common/webview/index`
- `pages/my/my-workorder/index`

### 分包页面

当前 `app.json` 中的分包包括：

- `pages/app/jk/DICT`
- `pages/app/jk/SJXS`
- `pages/app/jk/QSJTDWYWXX`
- `pages/app/jk/CLYY`
- `pages/app/yw/DICT`
- `pages/app/yw/BGWH`
- `pages/app/network`
- `pages/app/sc/CKXS`
- `pages/app/sc/QJGL`
- `pages/home/notice`
- `pages/home/notice-list`
- `pages/home/BGWH`
- `pages/remuneration`
- `pages/my/about`
- `pages/my/my-card`
- `pages/my/theme`
- `pages/my/help`
- `pages/my/feedback`
- `pages/my/settings`

注意：TabBar 页面必须保留在主包，分包 root 不应覆盖主包页面目录。

## 项目结构

```text
YunShuOA
├── app.js                         # 小程序入口：主题、会话恢复、心跳、更新管理、下拉刷新兜底
├── app.json                       # 页面、分包、全局组件、权限、TabBar 配置
├── app.wxss                       # 全局样式
├── package.json                   # npm 脚本、依赖和 lint 配置
├── project.config.json            # 微信开发者工具配置
├── project.miniapp.json           # 小程序端侧配置
├── openapi.json                   # 后端 OpenAPI 描述
├── POST.md                        # 接口调用说明
├── components
│   ├── custom-header              # 自定义页面头部
│   ├── excel-style                # Excel 风格表格/卡片组件
│   ├── nav-bar                    # 自定义导航栏
│   ├── search                     # 搜索组件
│   ├── tab-bar                    # 自定义底栏
│   └── styles                     # 组件通用样式
├── custom-tab-bar                 # 微信 custom tabBar 包装组件
├── pages
│   ├── home                       # 首页、公告、数据看板、BGWH
│   ├── app                        # 应用中心与业务应用
│   ├── workorder                  # 工单中心
│   ├── my                         # 个人中心
│   ├── login                      # 登录
│   ├── remuneration               # 酬金查询
│   └── common                     # webview、file-viewer 等公共页面/组件
├── static                         # SVG、图片、地图、业务图标等静态资源
├── miniprogram_npm                # 小程序 npm 构建产物
├── tests                          # Node 级轻量回归测试
└── utils                          # 跨页面共享模块，目录与文件使用小驼峰命名
    ├── format                     # 日期与时间格式化
    ├── map                        # 地理位置、移动地图、导航和定位跟踪
    ├── network                    # 请求、上传和公告接口
    ├── session                    # 登录态、密码和会话加密
    ├── ui                         # 主题行为和事件总线
    ├── vendor                     # 随小程序分发的第三方库
    └── workOrder                  # 工单归属、查重、走访记录和商机详情
```

## 公共工具层

### `utils/network/request.js`

统一封装：

- `request`
- `requestStream`
- `uploadFile`
- `getBaseUrl`
- `buildUrl`
- `buildTrustedFileUrl`

默认后端地址（占位，需替换为你自己的服务）：

```text
https://api.example.com/api
```

非正式环境可通过本地缓存 `apiBaseUrl` 覆盖；正式版会强制使用默认生产地址。

请求层行为：

- 登录、验证码、公钥、挑战和刷新请求使用 `X-Encryption-Mode: none`，通过 HTTPS 交换 JSON。
- 已登录的业务请求携带 `Authorization: Bearer <token>`、`X-Encryption-Mode: cbc-hmac`、`X-Session-Encryption: true` 和 `X-Content-Encrypted: true`。文件上传仍使用 multipart 表单。
- GET 参数通过 `payload` 加密拼接。
- POST、PUT、PATCH 和 DELETE 的 JSON 请求体包装为 `{ payload: "..." }`。
- 业务响应含 `payload` 时先验证 HMAC，再解密。
- access token 过期时尝试 `/auth/refresh`，用新令牌和会话密钥重试。服务端确认会话吊销或刷新失效时清理登录态。
- `SESSION_KEY_MISSING` 触发一次刷新和业务重试。无法恢复会话密钥时重新登录。`CLIENT_ENCRYPTION_OUTDATED` 提示更新小程序。
- 刷新单飞：并发 401 共用同一个刷新 Promise；刷新请求本身固定 `none` 明文，绝不带 `Authorization`。服务端未轮换 refresh token 时保留原值。
- 会话密钥存放在 `App.globalData.__sessionCrypto`（不落缓存），页面切换、子包模块重新实例化后仍可取回；模块内变量只做缓存。
- 缺会话密钥时先刷新再决定降级方式：公共接口（`allowUnauth`，如应用目录）退化为明文访客请求，避免整页空白；受保护接口遇限流/网络故障抛 429 并保留登录态，仅当刷新被服务端明确拒绝时才清登录态回登录页。
- 文件下载通过 `buildTrustedFileUrl` 限制到可信 HTTPS 源。

### `utils/session/auth.js`

统一封装：

- Token 和 refresh token 读写。
- 记住登录窗口。
- 用户信息缓存。
- 启用「记住登录」时在微信本地存储保留令牌，冷启动通过刷新恢复会话密钥。
- 升级时清理旧版 `enc:` 格式的令牌，用户需重新登录一次。
- `ensureLogin`、`showLoginModal`。
- `/auth/me` 用户信息刷新。
- `/auth/logout` 退出登录。

### `utils/session/sessionCrypto.js`

- 会话密钥与 access token 绑定，仅保存在内存。
- 使用 AES-256-CBC、HMAC-SHA256 和每条消息独立的随机 IV。

### `utils/map/mapServices.js`

- 地图 Key 获取。
- 坐标缓存 Key。
- 逆地理解析。
- 点位名称缓存。
- 工单、巡检、路径规划等位置相关页面复用。

### 其他工具

- `utils/network/notice.js`：通知公告列表和详情。
- `utils/ui/eventBus.js`：轻量事件总线。
- `utils/ui/themeBehavior.js`：页面/组件主题行为。
- 登录页面使用 `pages/login/loginSecurity.js` 处理登录安全流程。

## 安全与会话策略

- 登录态优先保存在内存；开启记住登录时持久化到 storage。
- access token / refresh token 在 storage 中以 `enc:` 包装。
- 小程序启动时执行 `auth.restoreSession()`。
- 已登录状态下启动 `/auth/ping` 心跳，每 30 秒检测会话。
- 小程序进入后台时停止心跳，回到前台时恢复。
- 401 会触发刷新 token；刷新失败或会话吊销则清理登录态。
- 正式版禁用请求/响应详情日志。
- 通用文件预览和业务文件下载只允许可信 HTTPS 源。

安全注意：

- 客户端 AES Key/IV 可被反编译还原，不能作为安全边界。
- 后端必须对每个业务接口做鉴权、权限、数据范围、对象归属和限流校验。
- 前端应用入口 `authorized` 只影响 UI，不应替代后端权限。

更多安全约定见 [安全与会话策略](#安全与会话策略)。

## 开发与运行

### 1. 克隆并安装依赖

```bash
git clone https://github.com/DiaoFuYuan/YunShuOA.git
cd YunShuOA
npm install
```

### 2. 导入微信开发者工具

用微信开发者工具「导入项目」，选择本仓库根目录，AppID 填写你自己的小程序 AppID（仓库内为占位值 `touristappid`，可直接以「测试号」方式打开）。

确保开发者工具已构建 npm，使 `miniprogram_npm/` 与依赖版本匹配。

### 3. 配置后端地址

1. `utils/network/request.js` 的 `DEFAULT_BASE_URL`；
2. `pages/login/index.js` 的 `STATIC_ASSET_ORIGIN`；
3. `pages/home/index.js` 的 `DEFAULT_ANNOUNCEMENT_HERO_URL`；
4. `utils/map/mobileMap.js` 的 `MOBILE_MAP_URL`。

以上默认值均为 `example.com` 占位域名，需替换为你自己的服务地址，并在小程序后台配置 request 合法域名。

### 3. 常用命令

```powershell
npm test
npm run lint
npm run lint:fix
```

`npm test` 运行 `tests/` 下的全部 `*.test.js`。单独验证采集接口可运行 `npm run test:collection`，验证下线应用入口可运行 `npm run test:retired-apps`。

### 4. 已知验证现状

项目存在历史 ESLint 噪声，`npm run lint` 可能因无关旧问题失败。做局部改动时，优先执行受影响页面的 Node 测试和 scoped lint。

常见 scoped lint：

```powershell
npx eslint@8.49.0 pages\workorder --ext .js
npx eslint@8.49.0 pages\app\sc\CKXS --ext .js
npx eslint@8.49.0 pages\app\sc\QJGL --ext .js
```

## 后端应用入口配置

新增应用入口通常需要后端配置 `sys_app` 和 `sys_appermission`。

示例：

```sql
INSERT INTO sys_app (app_id, app_name, category_id, category_name, icon, path, sort)
VALUES (
  'qjgl',
  '弃降管理',
  '0',
  '市场',
  '/static/fontawesome/solid/download.svg',
  '/pages/app/sc/QJGL/index',
  5
);

INSERT INTO sys_appermission (phonenumber, app_id, status)
VALUES ('13800000000', 'qjgl', '0');
```

前端新增页面时需要同时满足：

- 页面文件存在。
- `app.json` 的 `pages` 或 `subpackages` 已注册。
- 后端 `path` 与注册路径完全一致。
- `pages/app/index.js` 的合法路由校验能识别该路径。

## 文件与预览约定

- 受保护文件不直接塞给 `<image>`，需要先用带 `Authorization` 的 `wx.downloadFile` 下载到临时路径。
- 通用文件预览组件位于 `pages/common/file-viewer/index.*`。
- 图片类型直接预览；文本类型通过 `wx.request` 读取；Office/PDF 等走 `wx.openDocument`。
- 文件地址必须通过 `buildTrustedFileUrl` 校验，避免打开非业务域名。

## 分包与体积注意事项

微信小程序上传时需要关注主包体积和资源大小：

- TabBar 页面必须在主包。
- 分包 root 不能覆盖主包页面目录。
- 图片、视频、SVG 等静态资源应按业务域归档到 `static/`。
- 大功能优先放入分包，例如 `pages/app/sc/CKXS`、`pages/app/sc/QJGL`。

常见报错：

```text
"pages/home/index" Should not exist in "subPackages"
```

原因是分包 root 覆盖了主包页面。解决方式是把分包 root 下沉到具体功能目录。

## 维护约定

历史触客由 `components/visit-history` 统一展示，每次记录可显示 `YYYY-MM-DD HH:mm:ss` 时间。
根据后端提供的触客时间联调指引，历史查询统一使用 `GET /sc_wifi_tasklist/{task_id}/progress?include_time=true`，继续通过 `utils/network/request.js` 鉴权和解密响应。每次记录读取服务端 `visit_status` 和 `visit_time`；旧记录时间为 `null` 或返回旧版状态字符串时只展示状态，不使用本机时间补齐。

待办卡片按任务批量查询触客记录，筛选每个点位以“不在家”开头的状态，取最新有效服务端时间显示打卡标记。查询与距离计算、地名解析互不阻塞。写入接口和请求体保持原样，成功提交后重新查询；不再读写本机触客时间、打卡时间缓存。相对时间沿用产品规则：2 小时内按分钟/小时显示，30 分钟显示“半小时前已打卡”，超过 2 小时同日显示“今天（HH:mm）已打卡”，跨日显示“昨天/N天前已打卡”。

- 新接口优先走 `utils/network/request.js`，不要在页面里重复封装鉴权、加密和 401 逻辑。
- 新上传优先走 `uploadFile`。
- 新受保护文件下载优先走 `buildTrustedFileUrl`。
- TabBar 名称、路由、`getTabBar().setData({ value })` 必须保持一致。
- 工单关联字段 `wifi_data_id` 属于隐藏链路字段，不在 UI 暴露，但提交时要保留。
- CKXS/QJGL 最终状态应以后端工单状态为准，前端只做展示分组和交互引导。

## 敏感信息与占位清单

本仓库在公开前已做过脱敏处理，所有被替换的位置与实际取值如下，便于你按需改回或替换为自己的配置。

| 项目 | 仓库中的占位值 | 位置 |
| --- | --- | --- |
| 小程序 AppID | `touristappid` | `project.config.json` |
| 公众号 / 服务号 ID | `gh_xxxxxxxxxxxxxx` | `app.miniapp.json` |
| 后端 API 域名 | `https://api.example.com/api` | `utils/network/request.js` |
| 静态资源域名 | `https://static.example.com` | `pages/login/index.js`、`pages/home/index.js`、`pages/home/index.wxml`、`utils/map/mobileMap.js` |
| 站点备案号 | `示例站点备案号（部署时替换）` | `pages/login/index.wxml`、`pages/my/about/index.wxml` |
| 示例手机号 | `13800000000` | `README.md`（后端应用授权 SQL 示例） |
| 公司 / 个人署名 | `YunShuOA Contributors`、`示例企业 OA 运维团队` | `pages/login/index.wxml`、`pages/my/about/index.*`、`pages/my/index.wxml` |
| 本机绝对路径 | 已清空 | `project.miniapp.json`（图标 / 启动图） |

说明：

- 仓库内**不包含**任何真实密钥、私钥、证书、Token 或用户数据；登录、加密与地图 Key 均由后端接口下发。
- 示例 POI / 企业名称为公开地图地名与虚构占位，用于列表兜底展示，可按需替换。
- `project.private.config.json`、`miniprogram_npm/`、`node_modules/` 已在 `.gitignore` 中排除。

如果你在自己的部署中发现遗漏的敏感信息，欢迎提 Issue 或 PR 说明。

## 致谢

- UI 组件：[TDesign Miniprogram](https://github.com/Tencent/tdesign-miniprogram)
- 图表：[uCharts](https://github.com/16cheng/uCharts)
- 加密：[crypto-js](https://github.com/brix/crypto-js)、[jsencrypt](https://github.com/travist/jsencrypt)
- 图标：Font Awesome、Heroicons
- 初始脚手架：`tdesign-miniprogram-starter`

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。

```text
Copyright (c) 2022 leejimqiu (tdesign-miniprogram-starter)
Copyright (c) 2026 YunShuOA Contributors
```

## 免责声明

- 本项目为通用企业 OA 前端脚手架，示例业务字段（客户姓名、身份证、号码、工单等）仅用于界面对齐，不包含可用的真实数据。
- 使用时请自行确保符合所在企业的信息安全、数据合规与隐私保护要求，并自行承担部署与运营责任。

