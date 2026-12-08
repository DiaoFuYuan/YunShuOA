# 云枢OA 管理端后端（admin-server）

> YunShuOA 的四个板块之一：为 [`admin-web/`](../admin-web/README.md) 提供 REST API，并与小程序后端共享账号、权限与业务数据。

[← 返回项目总览](../README.md)

**状态：✅ 已开源** —— FastAPI + SQLAlchemy 2.x（async）+ APScheduler，RBAC、数据范围与 AES-GCM 通道加密。

## 快速开始

```bash
cd admin-server
python -m venv .venv && source .venv/bin/activate
pip install -e .
cp .env.example .env               # 填写数据库 / Redis / 密钥
python app.py --env=prod           # 默认监听 127.0.0.1:9099
```

首次启动会自动建表并同步基础角色数据（`config/db_bootstrap/`）。

- 环境变量说明见 [`.env.example`](.env.example)
- 工程说明见 [`REMEAD.md`](REMEAD.md)

## 职责边界

| 能力 | 说明 |
| --- | --- |
| 管理员认证 | 账号密码 + 二次验证、会话、登录审计、强制下线 |
| RBAC | 角色、权限码、数据范围（本人/部门/全部） |
| 组织与账号 | 员工与手机号账号、部门树、启停用 |
| 应用目录 | `sys_app` 增删改、分类与排序、图标上传 |
| 应用授权 | `sys_appermission` 授权/回收，返回给小程序端 `authorized` |
| 业务审核 | 触客蓄水、弃降、现场办结的审批与退回、批量处理 |
| 公告 | 公告发布、置顶、紧急公告 |
| 统计 | 工单、触客、酬金、隐患整治看板与导出 |
| 审计 | 操作日志、登录日志、数据变更留痕 |

## 与小程序后端的关系

```text
admin-server  ──写──>  sys_app / sys_appermission / 工单 / 公告
miniprogram-server ──读─>  上述同一批表，向小程序端输出 authorized、工单状态、公告
```

关键约束：

- **权限只在服务端裁决**：小程序端 `authorized` 字段仅是 UI 提示，真实权限校验发生在 `miniprogram-server`。
- **状态机统一**：工单从「待管理员审批」到「已办/退回」的流转规则由管理端后端维护，小程序端只做展示分组。
- **会话互不越权**：管理端 token 与小程序端 token 属于不同受众（audience），不可互换使用。

## 接口范围（规划）

```text
管理员认证
  POST /admin/auth/login
  POST /admin/auth/verify-code
  POST /admin/auth/logout
  GET  /admin/auth/me

组织与权限
  /admin/users            账号增删改查、启停用、重置密码
  /admin/departments      部门树
  /admin/roles            角色与权限码
  /admin/audit-logs       操作与登录日志

应用与授权
  /admin/apps             应用目录维护
  /admin/app-permissions  按手机号授权 / 回收

业务审核
  /admin/orders/ckxs      触客蓄水审核
  /admin/orders/qjgl      弃降审核
  /admin/orders/xcbj      现场办结审核

公告与统计
  /admin/notices          公告发布与置顶
  /admin/stats/*          看板聚合与导出
```

## 目录规划

```text
admin-server/
├── app/
│   ├── api/admin/        # 路由：auth / users / roles / apps / orders / notices / stats
│   ├── core/             # 配置、鉴权中间件、RBAC、审计
│   ├── models/
│   ├── schemas/
│   └── services/
├── migrations/
├── tests/
└── README.md
```

## 待办

- [ ] 骨架工程与配置模板（`.env.example`）
- [ ] 管理员认证 + RBAC + 数据范围
- [ ] 应用目录与授权接口（对齐 `sys_app` / `sys_appermission`）
- [ ] 三类工单审核接口与状态机
- [ ] 公告与统计导出
- [ ] 审计日志
