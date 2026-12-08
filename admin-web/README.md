# 云枢OA 管理端前端（admin-web）

> YunShuOA 的四个板块之一：面向管理员与内勤的 Web 管理后台。

[← 返回项目总览](../README.md)

**状态：✅ 已开源** —— React 18 + TypeScript + Vite + ECharts 实现的管理后台前端。

## 快速开始

```bash
cd admin-web
npm install
cp .env.example .env
npm run dev        # 本地开发，默认 127.0.0.1:3296
npm run build      # 生产构建，产物在 dist/
```

构建后的 `dist/` 交由 Nginx 或任意静态服务器托管；接口前缀默认 `/prod-api`，
需在网关层反代到 [`admin-server/`](../admin-server/README.md)。

- 环境变量说明见 [`.env.example`](.env.example)
- 数据库结构说明见 [`database.md`](database.md)，接口说明见 [`fastapi.md`](fastapi.md)

## 定位

小程序端解决「一线人员在外跑业务」，管理端解决「谁有权限、单子怎么审、数据怎么看」。两端共用同一套账号、权限与应用目录，因此管理端的组织/权限模型必须与 [`miniprogram-server/`](../miniprogram-server/README.md) 保持一致。

## 页面范围（规划）

| 模块 | 页面 | 说明 |
| --- | --- | --- |
| 登录 | 账号登录 / 二次验证 | 与小程序端共用账号体系，管理端强制密码 + 验证码 |
| 工作台 | 概览看板 | 待审工单、今日触客、点位覆盖、异常告警 |
| 组织与权限 | 账号管理、角色、数据范围 | 对应 `sys_appermission`，按手机号授权应用入口 |
| 应用管理 | 应用目录、分类、排序、图标 | 写入 `sys_app`，决定小程序端应用市场显示什么 |
| 工单审核 | 触客蓄水、弃降、现场办结 | 审批通过/驳回、退回原因、批量处理 |
| 公告 | 公告发布、紧急公告、富文本编辑 | 对应 `/notices/` |
| 数据 | 酬金、商机、隐患整治 | 表格 + 导出 |
| 系统 | 操作日志、登录日志 | 审计 |

## 接口边界

管理端**不复用**小程序端的会话加密协议（`X-Encryption-Mode: cbc-hmac` 是为小程序弱环境设计的），而是走标准 Bearer Token + CSRF 防护，接口由 [`admin-server/`](../admin-server/README.md) 提供。

两端共享的数据与表：

```text
sys_app              应用目录（小程序端读，管理端写）
sys_appermission     应用授权（管理端写，小程序端读）
工单主表             管理端审核，小程序端提交
公告主表             管理端发布，小程序端展示
```

## 技术选型（建议）

- 框架：Vue 3 + Vite（或 React + Vite）
- 组件：TDesign Vue Next —— 与小程序端 `tdesign-miniprogram` 保持同一视觉体系
- 状态：Pinia
- 权限：路由级 + 按钮级，权限码与后端 RBAC 对齐

## 目录规划

```text
admin-web/
├── src/
│   ├── api/           # 按域拆分的请求封装
│   ├── components/    # 通用表格、表单、状态标签
│   ├── layouts/       # 侧边栏 + 顶栏 + 多标签页
│   ├── views/         # 各业务页面
│   ├── stores/        # 用户、权限、字典
│   └── router/
├── .env.example       # 后端地址等占位配置
└── README.md
```

## 待办

- [ ] 初始化工程与设计令牌（颜色、圆角、间距对齐小程序端）
- [ ] 登录与 RBAC 骨架
- [ ] 应用目录管理（与 `sys_app` 对齐）
- [ ] 工单审核工作流
- [ ] 公告发布与富文本编辑
