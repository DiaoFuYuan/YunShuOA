# 云枢OA 小程序后端（miniprogram-server）

> YunShuOA 的四个板块之一：为 [`miniprogram/`](../miniprogram/README.md) 提供 REST API 的后端服务。

[← 返回项目总览](../README.md)

**状态：✅ 已开源** —— FastAPI + SQLAlchemy 2.x（async）+ Redis，含会话加密、限流、OCR 自动审核与定时任务。

## 快速开始

```bash
cd miniprogram-server
python -m venv .venv && source .venv/bin/activate
pip install -e .                      # 或按 pyproject.toml 自行安装
cp .env.example .env                  # 填写数据库 / Redis / 密钥
python check_config.py                # 配置自检
gunicorn app.main:app --config gunicorn.conf.py   # 生产启动
```

开发调试可用 uvicorn：

```bash
uvicorn app.main:app --host 127.0.0.1 --port 36474
```

- 环境变量说明见 [`.env.example`](.env.example)
- 数据库变更脚本见 [`migrations/`](migrations/)
- 接口文档见 [`api.md`](api.md)，工程说明见 [`REMEAD.md`](REMEAD.md)

> OCR 能力依赖 PaddleOCR 模型权重，首次使用时会自动下载到 `~/.paddlex/official_models/`；
> 若需离线部署，请按 PaddleOCR 官方文档预先放置模型并设置 `PADDLEX_HOME`。

## 职责边界

| 能力 | 说明 |
| --- | --- |
| 认证与会话 | 手机号密码登录、验证码登录、微信登录、刷新令牌、心跳、强制下线 |
| 会话加密 | 业务请求/响应 payload 的 AES-256-CBC + HMAC-SHA256 编解码与密钥下发 |
| 权限与数据范围 | 应用入口授权（`sys_app` / `sys_appermission`）、对象归属、数据可见范围、接口限流 |
| 业务接口 | 公告、应用目录、工单（待办/已办/退回）、市场经营、集客支撑、云网运维、酬金查询 |
| 文件服务 | 受保护附件的上传、鉴权下载与预览 URL 签发 |
| 第三方能力 | 身份证 OCR、地图与 POI 检索密钥下发（`amap_key` / `tencent_map_key`） |

## 接口契约

- 机器可读： [`miniprogram/openapi.json`](../miniprogram/openapi.json)
- 人读说明： [`miniprogram/POST.md`](../miniprogram/POST.md)

主要端点分组：

```text
认证与会话
  POST /auth/publickey        下发登录用 RSA 公钥 + kid
  POST /auth/challenge        下发挑战串
  POST /auth/send-code        发送短信验证码
  POST /auth/phone/login      手机号 + 密码登录
  POST /auth/phone/code-login 手机号 + 验证码登录
  POST /auth/wechat/login     微信 code 登录
  POST /auth/refresh          刷新 access token 并轮换 enc_key
  GET  /auth/me               当前用户信息
  GET  /auth/ping             心跳与会话有效性探测
  PUT  /auth/update           更新个人资料
  POST /auth/change-password  修改密码
  POST /auth/logout           退出登录
  POST /auth/force-logout     强制下线

应用与公告
  GET  /apps/list             应用目录（分类 + 是否授权）
  GET  /notices/              公告列表
  GET  /notices/{id}          公告详情

业务域
  /sc_ckxs/                   触客蓄水（含 upload/app_imgs、upload/inquiry_comparison）
  /sc_qjgl/                   弃降管理（含 upload/image、upload/video、idcard/recognize、{id}/resubmit）
  /sc_xcbj/                   现场办结
  /sc_wifi_tasklist/          WiFi 任务点位与触客进度
  /remunerations/             酬金看板与明细
  /ai/chat                    智能问答（含 stream 流式）
```

## 必须实现的横切约定

1. **传输加密**
   - 登录、公钥、挑战、刷新等引导接口使用 `X-Encryption-Mode: none` 明文 JSON。
   - 登录成功返回 `access_token`、`refresh_token`、`enc_key`、`expires_in`；`enc_key` 与 access token 绑定。
   - 业务请求体为 `{ "payload": "<base64>" }`，响应同样以 `payload` 返回，客户端先验 HMAC 再解密。
   - 未带 `Authorization` 的受保护接口一律 401。

2. **刷新与吊销**
   - `/auth/refresh` 只接受 refresh token，不要求 access token；单飞刷新，同一 refresh token 并发只能成功一次。
   - 轮换 refresh token 时必须返回新的 `refresh_token`；未轮换则沿用原值。
   - 会话被吊销（管理员强制下线、改密）后，refresh 与业务接口都必须明确拒绝。

3. **错误语义**
   - 401：未认证 / token 过期（客户端据此触发刷新）。
   - 403：已认证但无权限，或会话已被吊销。
   - 429：限流或会话密钥暂不可用（客户端保留登录态、稍后重试）。
   - `SESSION_KEY_MISSING`、`CLIENT_ENCRYPTION_OUTDATED` 作为业务错误码返回，供客户端降级处理。

4. **安全底线**
   - 客户端 AES Key / IV 可被反编译还原，不能作为安全边界；每个业务接口都要在服务端做鉴权、权限、数据范围、对象归属与限流校验。
   - 身份证、手机号、客户姓名等敏感字段按最小必要原则返回，日志脱敏。

## 数据表约定

新增应用入口需要两张表配合（示例见 [`miniprogram/README.md`](../miniprogram/README.md#后端应用入口配置)）：

```sql
sys_app            (app_id, app_name, category_id, category_name, icon, path, sort)
sys_appermission   (phonenumber, app_id, status)
```

## 目录规划

```text
miniprogram-server/
├── app/
│   ├── api/          # 路由：auth / apps / notices / workorder / market / dict / network / ai
│   ├── core/         # 配置、加密编解码、异常与中间件
│   ├── models/       # ORM 模型
│   ├── schemas/      # 请求/响应模型
│   └── services/     # 业务编排（工单流转、查重、触客进度）
├── migrations/
├── tests/
└── README.md
```

## 待办

- [ ] 落地骨架工程与配置模板（`.env.example`）
- [ ] 实现认证与会话加密协议，并对齐 `openapi.json`
- [ ] 实现应用目录、公告、工单、市场经营四组核心接口
- [ ] 补齐附件上传与鉴权下载
- [ ] 提供本地开发用的种子数据与测试用例
