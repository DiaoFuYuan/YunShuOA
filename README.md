# YunShuOA

> 云枢OA —— 面向企业办公、市场经营、集客支撑与云网运维的办公协同平台，由**四个可独立部署的板块**组成。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Module](https://img.shields.io/badge/modules-4-blue.svg)](#板块总览)
[![WeChat MiniProgram](https://img.shields.io/badge/WeChat-MiniProgram-07c160.svg)](https://developers.weixin.qq.com/miniprogram/dev/framework/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DiaoFuYuan/YunShuOA/pulls)

## 项目简介

YunShuOA 是一套企业办公协同平台，业务覆盖：首页办公入口与公告、应用市场、工单中心（待办/已办/退回）、市场经营（触客蓄水、弃降管理、酬金查询、商机池）、集客支撑（DICT 支撑与接单）、云网运维（故障巡检、路径规划）以及个人中心与登录会话体系。

工程按前后端、端侧、管理侧拆成四个板块，可分别开发、分别部署：

## 板块总览

| 板块 | 目录 | 说明 | 状态 |
| --- | --- | --- | --- |
| **云枢OA 小程序前端** | [`miniprogram/`](miniprogram/README.md) | 微信小程序原生 + TDesign，一线人员日常使用 | ✅ 已开源 |
| **云枢OA 小程序后端** | [`miniprogram-server/`](miniprogram-server/README.md) | 小程序 API 服务，含会话加密与权限校验 | ✅ 已开源 |
| **云枢OA 管理端前端** | [`admin-web/`](admin-web/README.md) | 管理后台 Web，账号/权限/工单/公告/看板 | ✅ 已开源 |
| **云枢OA 管理端后端** | [`admin-server/`](admin-server/README.md) | 管理端 API 服务，RBAC 与业务审核流转 | ✅ 已开源 |

> 四个板块现已全部开源，均可独立部署。各板块的启动方式见其目录下的 README。

## 界面预览

以下截图来自 `miniprogram/`，已做脱敏处理。

| 首页 · 办公入口 | 应用市场 | 个人中心 |
| --- | --- | --- |
| <img src="docs/screenshots/miniprogram-home.png" width="260" alt="首页"> | <img src="docs/screenshots/miniprogram-apps.png" width="260" alt="应用市场"> | <img src="docs/screenshots/miniprogram-profile.png" width="260" alt="个人中心"> |

## 架构与数据流

```mermaid
flowchart LR
  MP["小程序前端<br/>miniprogram/"] --> MPS["小程序后端<br/>miniprogram-server/"]
  AW["管理端前端<br/>admin-web/"] --> AS["管理端后端<br/>admin-server/"]
  MPS --> DB[("业务数据库<br/>MySQL / Redis")]
  AS --> DB
  MPS -. 共享账号、权限、应用目录 .-> AS
```

端到端约定：

- 小程序与后端之间统一走 HTTPS REST；登录后的业务请求携带 `Authorization: Bearer <token>` 与 `X-Encryption-Mode: cbc-hmac`，请求/响应体为加密 payload。
- 会话密钥 `enc_key` 与 access token 绑定，仅保存在小程序内存；access token 过期走 `/auth/refresh` 单飞刷新。
- 应用入口、权限与数据可见范围一律由后端裁决，前端 `authorized` 字段只影响 UI。

## 目录结构

```text
YunShuOA
├── miniprogram/          # 云枢OA 小程序前端（微信小程序原生 + TDesign）
│   ├── pages/            # 首页、应用中心、工单、我的、登录、酬金、公共页
│   ├── components/       # 自定义头部、表格、TabBar、搜索、历史记录等
│   ├── utils/            # 请求层、会话与加密、地图、工单与主题工具
│   ├── static/           # 图标、插画、地图与品牌资源
│   ├── tests/            # Node 级回归测试
│   ├── openapi.json      # 小程序后端接口契约
│   └── POST.md           # 接口调用说明
├── miniprogram-server/   # 云枢OA 小程序后端（FastAPI）
├── admin-web/            # 云枢OA 管理端前端（React + Vite）
├── admin-server/         # 云枢OA 管理端后端（FastAPI）
└── docs/screenshots/     # 项目截图
```

## 快速开始（小程序前端）

```bash
git clone https://github.com/DiaoFuYuan/YunShuOA.git
cd YunShuOA/miniprogram
npm install
```

1. 微信开发者工具「导入项目」，选择 `miniprogram/` 目录，AppID 用你自己的（仓库内为占位值 `touristappid`，可直接以测试号打开）。
2. 在开发者工具里「构建 npm」，生成 `miniprogram_npm/`。
3. 把 `utils/network/request.js`、`pages/login/index.js`、`pages/home/index.js`、`utils/map/mobileMap.js` 里的 `example.com` 占位域名换成你的服务地址，并在小程序后台配置 request 合法域名。
4. 运行自测：`npm test`。

## 快速开始（后端与管理端）

三个后端/管理端板块均已开源，启动前请先复制 `.env.example` 为 `.env`，并按实际环境填写数据库、Redis 与密钥：

| 板块 | 目录 | 启动命令 |
| --- | --- | --- |
| 小程序后端 | `miniprogram-server/` | `pip install -e . && python check_config.py && gunicorn app.main:app --config gunicorn.conf.py` |
| 管理端后端 | `admin-server/` | `pip install -e . && python app.py --env=prod` |
| 管理端前端 | `admin-web/` | `npm install && npm run build` |

各板块的详细说明见其目录下的 README：

- [`miniprogram-server/README.md`](miniprogram-server/README.md)
- [`admin-server/README.md`](admin-server/README.md)
- [`admin-web/README.md`](admin-web/README.md)

### 数据库要求

- MySQL 8.0.4+（用到 `JSON_TABLE`）
- 字符集 `utf8mb4`
- 建议分库：`biz_CoreData`（业务）与 `sys_AppData`（系统/权限）
- 建表与变更脚本见 `miniprogram-server/migrations/` 与 `admin-server/config/db_bootstrap/`

## 功能一览（小程序端）

- **首页**：Bento 办公入口、公告滚动与弹窗、隐患整治分析、终端维护申请。
- **应用市场**：后端 `/apps/list` 驱动的分类应用矩阵、搜索、常用应用、路由白名单校验。
- **工单中心**：待办/已办/退回三类任务，点位 500 米定位校验后才可查看详情。
- **市场经营**：触客蓄水、弃降管理（身份证 OCR、照片上传）、商机池、数字化酬金看板。
- **集客支撑**：DICT 支撑填报与接单广场（Excel 风格工单表格）。
- **云网运维**：故障巡检、路径规划（驾车/步行/骑行）、移动地图联动。
- **个人中心**：手机号/微信/验证码登录、记住登录、名片、主题、设置、反馈。

## 敏感信息与占位清单

本仓库在公开前已做脱敏处理，便于你按自己的环境替换：

| 项目 | 仓库中的占位值 | 位置 |
| --- | --- | --- |
| 小程序 AppID | `touristappid` | `miniprogram/project.config.json` |
| 公众号 / 服务号 ID | `gh_xxxxxxxxxxxxxx` | `miniprogram/app.miniapp.json` |
| 后端 API 域名 | `https://api.example.com/api` | `miniprogram/utils/network/request.js` |
| 静态资源域名 | `https://static.example.com` | `miniprogram/pages/login/index.js`、`pages/home/index.js`、`pages/home/index.wxml`、`utils/map/mobileMap.js` |
| 站点备案号 | `示例站点备案号（部署时替换）` | `miniprogram/pages/login/index.wxml`、`pages/my/about/index.wxml` |
| 示例手机号 | `13800000000` | `miniprogram/README.md`（后端应用授权 SQL 示例） |
| 公司 / 个人署名 | `YunShuOA Contributors`、`示例企业 OA 运维团队` | 登录页、关于页、个人中心 |
| 本机绝对路径 | 已清空 | `miniprogram/project.miniapp.json`（图标 / 启动图） |
| 截图中的组织名 | `示例团队` / `我们` | `docs/screenshots/*.png` |
| 数据库 / Redis 密码 | `change-me` | 各板块 `.env.example` |
| AES / JWT / 限流 / TOTP 密钥 | `change-me-*` | 各板块 `.env.example` |
| 示例姓名 | `张三` / `李四` | 测试与文档 |
| 示例身份证号 | `110101199001011234` | 测试与文档 |
| 示例内网 IP | `203.0.113.x`（RFC 5737 文档段） | `admin-server/config/security_config.py` 等 |
| 本机部署路径 | `/opt/yunshuoa` | 启动脚本与文档 |

说明：

- 仓库内不包含任何真实密钥、私钥、证书、Token 或用户数据；登录、加密与地图 Key 均由后端接口下发。
- 各板块**不提供 `.env` 实体文件**，请从 `.env.example` 复制后填写；`.env`、`*.pem`、`*.key` 等已在 `.gitignore` 中排除。
- 示例 POI / 企业名称为公开地图地名与虚构占位，用于列表兜底展示。
- 发现遗漏的敏感信息，欢迎提 Issue 或 PR。

## 技术栈

| 板块 | 技术栈 |
| --- | --- |
| 小程序前端 | 微信小程序原生 `WXML / WXSS / JavaScript`、TDesign Miniprogram、uCharts、crypto-js、jsencrypt、ESLint + Prettier |
| 小程序后端 | 待定（接口契约见 `miniprogram/openapi.json`） |
| 管理端前端 | 待定（建议与小程序端统一 TDesign 视觉体系） |
| 管理端后端 | 待定（需与小程序后端共享账号、权限与应用目录） |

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

- 本项目为通用企业 OA 平台前端实现，示例业务字段（客户姓名、身份证、号码、工单等）仅用于界面对齐，不包含可用的真实数据。
- 使用时请自行确保符合所在企业的信息安全、数据合规与隐私保护要求，并自行承担部署与运营责任。
