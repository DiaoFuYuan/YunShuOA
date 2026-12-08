# 云枢Studio 登录工作台 — 前端（SC 市场部）

基于 React 18 + TypeScript + Vite 构建的 WiFi 数据管理与调度工作台，提供地图可视化、数据批量导入、任务区域绘制与派发等功能。

## 技术栈

| 类别 | 技术 |
|------|------|
| 框架 | React 18 + TypeScript 5 |
| 构建 | Vite 6 |
| UI 图标 | lucide-react |
| 动效 | framer-motion |
| 样式 | Tailwind CSS 4 + CSS Modules |
| 地图 SDK | 高德地图 JS API 2.0（JS API Loader） |
| 数据处理 | xlsx（Excel 解析） |
| 加密 | Web Crypto AES-256-GCM（会话级传输加密）+ node-forge（RSA-OAEP 登录加密兜底） |

## 快速开始

```bash
# 安装依赖
npm install

# 启动开发服务器
npm run dev          # → http://127.0.0.1:5173

# 生产构建
npm run build         # → dist/

# 生产预览
npm run preview       # → http://127.0.0.1:4173

# 运行测试
npm test
```

### 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `VITE_CENTER_SLUG` | 中心标识（决定生产路径前缀） | `sc-center` |
| `VITE_REMOTE_API` | 远程后端 API 地址 | `https://www.example.com/dash-api` |
| `VITE_AMAP_KEY` | 高德 Web 端（JS API）Key | 必填 |
| `VITE_AMAP_SECURITY_JSCODE` | 高德 JS API 安全密钥；当前明文加载方式使用 | 二选一 |
| `VITE_AMAP_SERVICE_HOST` | 高德安全代理地址，格式如 `https://example.com/_AMapService` | 二选一 |

> **注意**：`VITE_AES_SECRET_KEY` 已移除。传输层 AES-256-GCM 密钥不再构建期注入，改由后端在登录/MFA/getInfo 时下发会话级密钥（仅存前端内存），见下文「登录与会话安全」。

生产构建基路径：`/dash/sc-center/`（由 `VITE_CENTER_SLUG` 决定）。

当前环境文件已配置 Web Key 与安全密钥，可直接加载高德 JS API 2.0。按高德官方建议，生产环境应优先在服务端保存安全密钥，并只向前端配置 `VITE_AMAP_SERVICE_HOST`。

## 生产部署

### 部署架构

```
浏览器 (HTTPS)
  → nginx:443 (www.example.com)
    → proxy_pass http://127.0.0.1:65444
      → nginx:26474
        → location /dash/sc-center/ → proxy_pass http://127.0.0.1:3296
                                         ↑ vite preview（dist/ 静态服务）
```

### Nginx 关键配置

```nginx
# SC 前端静态资源
location ^~ /dash/sc-center/ {
    proxy_pass http://127.0.0.1:3296;
}

# 后端 API
location ^~ /dash-api/ {
    proxy_pass http://127.0.0.1:9099/;
}
```

### 服务管理

```bash
# 构建 + 重启
cd dash-fastapi-frontend-sc
npm run build
kill $(ss -tlnp | grep 3296 | grep -oP 'pid=\K\d+')
nohup npm run preview -- --host 127.0.0.1 --port 3296 --strictPort > /tmp/sc-frontend.log 2>&1 &

# 查看日志
tail -f /tmp/sc-frontend.log
```

## 前端路由

登录后侧边栏导航与 URL 同步更新：

| 页面 | URL |
|------|-----|
| 地图管理 | `/dash/sc-center/dfymap` |
| 运营数据 | `/dash/sc-center/operation` |
| 数据报表 | `/dash/sc-center/data` |
| 收集管理 | `/dash/sc-center/collection` |
| 用户管理 | `/dash/sc-center/users` |
| 团队管理 | `/dash/sc-center/team` |
| 权限管理 | `/dash/sc-center/permission` |
| 应用授权 | `/dash/sc-center/app-authorization` |
| 部门管理 | `/dash/sc-center/department` |
| 组织设置 | `/dash/sc-center/organization` |
| 配置管理 | `/dash/sc-center/config` |

路由逻辑：
- `/` → 自动跳转 `/login`
- `/login` → 登录页（已登录则跳转 `/dfymap`）
- 未登录访问任何路径 → 自动跳转 `/login`
- 侧边栏点击 → `history.replaceState` 同步更新 URL
- 浏览器前进/后退 → `popstate` 事件恢复对应页面
- 页面无权限时自动跳转到首个可访问页面（依据 `my-access.tabs`）

## 权限与三级选项卡

侧边栏菜单与页面内容双层受控：

1. **一级菜单**：由 `my-access.tabs` 过滤（`hasNavigationAccess`）。
2. **三级选项卡**：数据报表（5 项）与收集管理（4 项）由 `my-access.forms` 过滤，某个 form 四类 action 全关时该项从菜单消失，空分组自动隐藏。
3. **单一数据源**：`common/Layout/dataReportNav.ts` 定义所有三级选项卡及其 `formKey`，侧边栏与身份授权页共用；新增选项卡只需改这里 + 后端 `config/menu_registry.py`。
4. **即时刷新**：权限页保存后通过 `app/Api/AuthorizationApi/accessEvents.ts` 广播，`AppShell` 重新拉取 `my-access`，菜单无需刷新页面即可更新。
5. **激活项兜底**：当前选项卡被关闭时自动切到同组第一个可见项；收集管理全关时退回数据报表。

权限键与接口的对应关系见 `fastapi.md` §13。

## API 代理

| 前缀 | 代理目标 | 用途 |
|------|----------|------|
| `/dash-api/` | `127.0.0.1:9099` (FastAPI) | 后端业务 API |

业务 API 在开发环境（`npm run dev`）走 Vite proxy，生产环境走 nginx。业务请求统一通过 `app/Api/shared/ApiBaseClient.ts` 的 `encryptedFetch`，自动携带 Cookie / CSRF Token。地点提示、逆地理编码和行政区边界直接使用高德 JS API 插件，不再请求腾讯 WebService。

若生产环境启用高德安全代理，可按官方约定将 `/_AMapService/` 转发到高德服务，并在代理端追加 `jscode`；安全密钥不要写入前端构建产物。

## 静态资源

所有 `static/` 下的资源通过 `utils/assetPath.ts` 统一管理路径：

```typescript
import { img, svg, video, loginBg } from "../../utils/assetPath";
const logo = img("logo.png");   // → /dash/sc-center/imgs/logo.png
const icon = svg("map/YD.svg"); // → /dash/sc-center/svg/map/YD.svg
```

修改 Vite `base` 配置后，所有资源路径自动更新，无需逐文件修改。

## 目录结构

```
dash-fastapi-frontend-sc/
├── index.html                     # HTML 入口
├── package.json                   # 依赖与脚本
├── vite.config.ts                 # Vite 配置
├── tsconfig.json                  # TypeScript 配置
├── .env.development               # 本地开发环境变量
├── REMEADE.md                     # 本文件
├── fastapi.md                     # SC 业务接口与联调说明
│
├── app/                           # 应用源码
│   ├── main.tsx                   # 应用入口（挂载 React 根节点）
│   ├── App.tsx                    # 根组件
│   ├── styles.css                 # 全局样式入口（@import 所有子模块 CSS）
│   │
│   ├── AppShell/                  # 应用壳（侧边栏导航 + 顶部栏 + 页面路由）
│   │   └── index.tsx
│   │
│   ├── MapManagement/             # ★ 地图工作台（核心页面）
│   │   ├── MapManagement.tsx      #   主页面（组装根）
│   │   ├── MapManagement.css      #   主页面布局样式（侧边面板、工具栏、地图容器）
│   │   ├── drawingTool.css        #   绘制确认浮层 + 任务列表项样式
│   │   ├── core/                  #   地图平台基础设施
│   │   │   ├── MapWorkbenchModel.ts #   工作台 UI 模型配置（工具栏、选项卡、过滤器）
│   │   │   ├── AmapSdk.ts         #     高德 JS API Loader 2.0 与安全配置
│   │   │   ├── AmapMapEngine.ts   #     高德覆盖物的中性地图适配层
│   │   │   ├── MapEngineGlobal.d.ts #   地图适配层全局类型声明
│   │   │   ├── MapTypes.ts        #     ★ 共享地图类型
│   │   │   ├── MapGeometry.ts     #     共享几何算法（凸包、裁剪、点在多边形内）
│   │   │   └── MapLoadStatus.ts   #     地图加载状态
│   │   ├── wifi/                  #   WiFi 数据模型 + 展示
│   │   │   ├── WifiMarkers.ts     #     ★ 核心数据模型（类型、合并、采样、边界计算）
│   │   │   ├── UseWifiMarkers.ts  #     WiFi 点位加载 Hook
│   │   │   ├── WifiMarkerCache.ts #     IndexedDB 持久化缓存
│   │   │   ├── WifiMarkerScope.ts #     点位缓存 key 与数据库范围条件
│   │   │   ├── WifiMarkerRenderer.ts #  地图标记渲染
│   │   │   ├── WifiMarkerFilters.ts #   点位筛选
│   │   │   ├── MarkerInfoPopup.tsx#     标记详情弹窗
│   │   │   ├── OperatorFilter.tsx #     运营商筛选器（联通/电信/移动/广电）
│   │   │   └── OperatorFilter.css
│   │   ├── import/                #   WiFi 批量导入
│   │   │   ├── BatchImportModal.tsx #   导入弹窗（选取→解析→预览→导入四阶段）
│   │   │   ├── ImportParser.ts    #     Excel/CSV 文件解析器
│   │   │   ├── ImportPayload.ts   #     数据校验 + 批次构建（单批上限 10000 行）
│   │   │   ├── CoordConvert.ts    #     坐标转换（BD09 ↔ GCJ-02）
│   │   │   └── BatchImportModal.css
│   │   ├── serviceCenter/         #   服务中心点位筛选
│   │   │   ├── ServiceCenterSelection.ts # 服务中心选项汇总与确认状态
│   │   │   ├── ServiceCenterLayerToggle.tsx # 服务中心复选确认弹窗
│   │   │   └── ServiceCenterToggle.css
│   │   ├── dispatch/              #   任务绘制 + 派发
│   │   │   ├── DrawingManager.ts  #     拖拽绘制多边形引擎（状态机：idle→drawing→confirming）
│   │   │   ├── UseDrawingTasks.ts #     绘制任务状态管理
│   │   │   ├── TaskSelection.ts   #     任务点位选择
│   │   │   ├── TaskStatus.ts      #     任务状态计算
│   │   │   ├── DispatchUserDrawer.tsx   # 用户选择侧边弹窗（搜索 + 三级级联 + 单选派发）
│   │   │   ├── DispatchUserFilters.tsx  # 用户筛选级联下拉
│   │   │   ├── DispatchUserList.tsx     # 可派发用户列表
│   │   │   ├── CurrentUser.ts     #     当前用户工具
│   │   │   └── DispatchUserDrawer.css
│   │   └── workbench/             #   地图工作台浮动工具栏、任务面板、状态控件
│   │       ├── MapWorkbench.tsx   #     工作台容器
│   │       ├── UsePlaceSearch.ts  #     地点搜索建议 Hook
│   │       ├── WorkbenchLoadingOverlay.tsx # 地图加载遮罩
│   │       ├── DrawingConfirmOverlay.tsx   # 绘制确认浮层
│   │       └── TaskDispatchDetailDrawer.tsx # 任务派发详情抽屉
│   ├── Api/                       # 后端 API 调用层（所有后端 fetch 集中管理）
│   │   ├── Api.ts                 #   统一 re-export
│   │   ├── shared/                #   请求基础设施
│   │   │   ├── ApiBaseClient.ts   #     ★ 统一请求层（Cookie/CSRF + 鉴权 + 401 + AES-GCM 会话加密）
│   │   │   └── sessionAesKey.ts   #     会话级 AES-256-GCM 密钥（仅存内存，登出即废）
│   │   ├── LoginApi/              #   登录、登出、当前用户信息
│   │   ├── WifiDataApi/           #   /api/sc/system/sc_wifi_data/*（查询、分页、批量导入）
│   │   ├── TaskListApi/           #   /api/sc/system/sc_wifi_tasklist/*（任务列表、派发状态）
│   │   ├── ScWifiDataApi/         #   sc_wifi_data 标准 CRUD 接口
│   │   ├── ScWifiTasklistApi/     #   sc_wifi_tasklist 标准 CRUD 接口
│   │   ├── UserApi/               #   用户管理（deptTree 层级树 + dept_path 按路径查用户 + 按 ID 查询）
│   │   └── AmapApi/               #   高德 JS API 地点提示、逆地理编码和行政区查询
│   │
│   ├── DataReports/               # 数据报表（5 个三级选项卡：场景化 3 + 非场景化 2）
│   │   ├── index.tsx              #   页面入口（页签、查询、分页、弹窗编排）
│   │   ├── shared.tsx             #   两个业务模块共用的状态、操作菜单、文件预览工具
│   │   ├── ckxs/                  #   触客蓄水表格、表单、payload、类型
│   │   ├── qjgl/                  #   弃降管理表格、表单、payload、类型
│   │   ├── onsite/                #   现场办结面板、表单、类型
│   │   └── css/styles.css
│   ├── CollectionManagement/      # 收集管理（蓝军收集 + 宣传/办理/违规取证）
│   │   ├── LjsjPage/              #   蓝军收集列表、详情、代建、审查
│   │   ├── QzsjPage/              #   取证收集列表、详情、代建、审查
│   │   └── styles.css

### 文件预览管线

`DataReports/shared.tsx` 中的 `buildPreviewUrl(dbPath)` 负责将数据库存储的相对文件路径转换为浏览器可访问的 URL。转换规则按路径前缀分流：

| DB 存储路径前缀 | 转换目标 | 服务方 |
|---|---|---|
| `/api/` 或 `http(s)://` | 原样返回 | 外部/已完整 |
| `/sc_qjgl/files/` | `buildApiUrl(dbPath.replace(...))` → `/dash-api/xcx_data/sc/qjgl/...` | **管理后台 StaticFiles 挂载** |
| `/sc_ckxs/files/` | `buildApiUrl(dbPath.replace(...))` → `/dash-api/xcx_data/sc/ckxs/...` | **管理后台 StaticFiles 挂载** |
| 其他相对路径 | `/api${dbPath}` | 小程序后端 Functions_web |

**StaticFiles 挂载点**（后端 `sub_applications/staticfiles.py`）：

| URL 挂载路径 | 磁盘目录 | 用途 |
|---|---|---|
| `/xcx_data/yw/yhzz` | `/opt/yunshuoa/xc_data/yw/yhzz` | 隐患整治现场打卡图片 |
| `/xcx_data/sc/qjgl` | `/opt/yunshuoa/xcx_data/sc/qjgl` | 弃降管理现场照片/视频 |
| `/xcx_data/sc/ckxs` | `/opt/yunshuoa/xcx_data/sc/ckxs` | 触客蓄水 APP图片/问查算比单 |

文件在管理后台通过 `StaticFiles` 直接提供，不经过业务路由的鉴权 `Depends`，因此 `<img>` / `<video>` 标签可以直接加载（浏览器自动携带同源 Cookie）。

文件预览 UI 在 `DataReports/index.tsx` 中以 Modal 实现：
- `type: "image"` → `<img>` 画廊网格布局
- `type: "video"` → `<video>` 播放器
- `type: "document"` 或图片后缀 → `<iframe>` 回退
│   │
│   ├── TeamManagement/            # 团队管理
│   ├── OrganizationManagement/    # 组织管理
│   ├── PermissionManagement/      # 身份授权管理（Tab/表单/数据范围 + 三级选项卡开关）
│   │   ├── index.tsx              #   页面（左侧菜单树 + 右侧配置区）
│   │   ├── navigation.ts          #   导航 → tabKey/formKeys 映射（从 dataReportNav 派生）
│   │   ├── useAuthorization.ts    #   授权状态 Hook
│   │   └── styles.css
│   ├── ConfigurationManagement/   # 配置管理
│   ├── UserManagement/            # 用户管理
│   └── AppShell/                  # 应用壳（加载 my-access，向 Layout 下发权限）
│
├── common/                        # 通用 UI 组件库
│   ├── Layout/                    # 全局布局（侧边导航 + 顶部栏 + 内容区）
│   │   ├── SideNav.tsx            #   侧边栏（按 tabs/forms 过滤菜单）
│   │   └── dataReportNav.ts       #   ★ 三级选项卡单一数据源（侧边栏与权限页共用）
│   ├── Modal/                     # 通用弹窗
│   ├── SearchInput/               # 搜索输入框（圆角药片风格）
│   ├── Button/                    # 通用按钮
│   ├── Icon/                      # 图标组件（基于 lucide-react 封装，支持 name + size）
│   ├── SegmentedControl/          # 分段控制器
│   └── ModuleOverview/            # 模块概览卡片
│
├── utils/                         # 工具函数
│   ├── assetPath.ts               # ★ 统一静态资源路径（img/svg/video/loginBg）
│   └── className.ts               # 类名拼接工具
│
├── static/                        # 静态资源（Vite publicDir）
│   ├── imgs/                      #   品牌 logo、地图卡片图片
│   ├── svg/map/                   #   地图标记图标（运营商 + 状态变体 + 自定义标记）
│   ├── videos/                    #   登录背景视频
│   └── login-bg/                  #   登录页 3D WebGL 资源
```

## 模块依赖关系

```
                                index.tsx（组装根）
                  ┌─────────┬─────┼────────┬──────────┐
                  ↓         ↓     ↓        ↓          ↓
                wifi/    import/ core/  workbench/ serviceCenter/
                  │                            ↕           ↕
                  └────────┬───────────────────┴───────────┘
                           ↓
                         Api/（后端接口层）
                           │
                     ┌─────┴─────┐
                     ↓           ↓
              encryptedFetch
              (Cookie/CSRF 统一入口)
                     │
                     ↓
               common/（通用 UI 组件）
```

- **wifi/** 是最底层的领域模型，被最多模块依赖
- **Api/** 是唯一直连后端的模块，所有 fetch 调用集中于此
- **ApiBaseClient** 提供 `encryptedFetch`、`fetchPageRows`、`fetchJsonData`、`postJsonMessage` 等统一请求工具
- **encryptedFetch** 统一携带 Cookie、为写请求附加 CSRF Token、处理 401，并在持有会话密钥时自动对 JSON 请求加密、对响应解密
- **core/** 提供跨模块共享的平台能力（地图 SDK、共享类型）
- **workbench/** 提供地图工作台浮动工具栏、任务面板和任务状态控件
- **dispatch/** 依赖绘制引擎，并通过 Api/ 获取用户列表完成派发
- **serviceCenter/** 从区县 WiFi 数据汇总筛选选项，只控制点位过滤，不绘制服务中心区域

## 命名规范

| 文件类型 | 命名风格 | 示例 |
|---------|---------|------|
| React 组件 `.tsx` | **PascalCase**（与组件名一致） | `BatchImportModal.tsx`、`MarkerInfoPopup.tsx` |
| 非组件模块 `.ts` | 现有模块多为 **PascalCase** 或领域名 | `WifiMarkers.ts`、`MapWorkbenchModel.ts` |
| 样式 `.css` | 与对应模块保持一致 | `DispatchUserDrawer.css`、`OperatorFilter.css` |
| 类型声明 `.d.ts` | 与 SDK/领域名保持一致 | `MapEngineGlobal.d.ts` |
| 目录 | 按现有领域目录保持稳定 | `serviceCenter/`、`MapManagement/`、`workbench/` |

## API 层约定

所有后端接口调用统一在 `app/Api/` 下管理：

```typescript
// 引用方式
import { fetchUsers, fetchWifiMarkerById, bulkImportWifiData } from "../Api/Api";
```

新增后端接口时，在 `app/Api/<DomainApi>/index.ts` 下新建业务域目录；跨 API 复用的请求逻辑放在 `app/Api/shared/`，并在 `app/Api/Api.ts` 中 `export *`。

当前已有两类 WiFi/任务接口：

- `WifiDataApi`、`TaskListApi`：地图工作台使用的接口层，包含批量导入、任务派发状态、点位详情等页面行为。
- `ScWifiDataApi`、`ScWifiTasklistApi`：对齐 `/api/sc/system/sc_wifi_data/*` 和 `/api/sc/system/sc_wifi_tasklist/*` 的标准 CRUD 接口层。

### 登录与会话安全

内部业务 API 的 JSON 请求/响应通过 `ApiBaseClient` 统一处理。当前安全策略是：

- 登录密码：`LoginApi` 先调用 `/api/sys/publicKey` 获取公钥，再用 RSA-OAEP(SHA-256) 生成 `password_cipher`，禁止提交明文密码。
- 登录验证：服务端签发一次性点击挑战，核验后返回短时 `captcha_ticket`；登录原子消费票据，并带 `X-Dash-Center: sc-center` 作为路由提示。
- 会话：浏览器端使用后端 `Secure; HttpOnly; SameSite=Lax` Cookie；JWT 只由后端为旧客户端保留，当前前端不存储、不发送。
- CSRF：`POST` / `PUT` / `PATCH` / `DELETE` 自动从 `XSRF-TOKEN` Cookie 读取令牌并写入 `X-CSRF-Token`。
- 传输加密：业务 JSON 请求/响应经 **AES-256-GCM 双向加密**。密钥为**会话级**——后端在登录/MFA 验证成功时生成并随响应下发 `enc_key`（64 位 hex），页面刷新后由 `getInfo` 响应重新下发；前端仅存内存（`shared/sessionAesKey.ts`），登出、401、30 分钟无操作超时立即清空。源码、`.env` 与构建产物中不再包含任何 AES 密钥。
- 加密开关：持有会话密钥时，请求自动携带 `X-Session-Encryption: true`，JSON body 加密为 `{ encrypted: true, data }` 并带 `X-Encrypted: true`；未持有密钥（登录前的验证码等接口）与 FormData/上传不加密。后端中间件对带开关的请求按会话密钥加解密，无开关的客户端（jk 前端、旧客户端）走全局密钥回退。
- 部署顺序：**必须先上线后端**（下发 `enc_key` + 中间件支持会话密钥），再上线本前端；顺序颠倒会导致业务接口解密失败。
- 安全边界：会话密钥仍可被 devtools 从浏览器内存读取（前端执行加解密必然持有密钥）。该层的收益是密钥不出现在代码/产物/仓库、每会话隔离、登出即废；第一道安全边界始终是 HTTPS + HttpOnly Cookie 会话。

**新增接口必须走 `ApiBaseClient` 的统一请求工具**，优先使用 `fetchPageRows`、`fetchJsonData`、`postJsonMessage`、`putJsonMessage`、`deleteJsonMessage`；需要自定义 `fetch` 行为时再直接使用 `encryptedFetch`：

```typescript
import {
  encryptedFetch,
  buildApiUrl,
  authJsonHeaders,
  readApiJsonResponse,
} from "../shared/ApiBaseClient";

// GET 请求（响应自动检测 encrypted 包装并用会话密钥解密）
const resp = await encryptedFetch(buildApiUrl("/api/xxx/list"), {
  method: "GET",
  headers: authJsonHeaders(),
});
const data = await readApiJsonResponse(resp);

// POST 请求（自动携带 Cookie 和 CSRF Token；持有会话密钥时 body 自动加密）
const resp = await encryptedFetch(buildApiUrl("/api/xxx"), {
  method: "POST",
  headers: authJsonHeaders(),
  body: JSON.stringify({ name: "xxx" }),
});
```
