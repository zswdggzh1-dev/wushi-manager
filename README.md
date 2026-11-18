# 物事管家 · 个人物品与任务管理工具

一个可完整使用的基础版本：**同一账号、同一后台、同一数据库**，电脑网页版与微信小程序端数据实时同步。

> 示例账号：`demo` / `demo1234`。其中的物品与任务均为**示例数据，仅用于功能测试，不代表真实物品**。请勿在示例数据中填写真实证件号、地址等敏感信息。

## 功能一览

| 模块 | 功能 |
|---|---|
| 物品管理 | 新增 / 查看 / 修改 / 删除；名称、分类、数量、位置、状态、备注、图片；搜索、筛选、电脑端批量整理 |
| 任务管理 | 新增 / 修改 / 删除 / 完成 / 恢复；日期、优先级、分类、备注；今日 / 待办 / 已完成 / 全部视图 |
| 账号 | 注册 / 登录；两端同账号；按用户隔离数据；退出即时撤销会话 |
| 同步与可靠性 | 跨设备实时同步；防重复提交（幂等+指纹）；修改冲突检测（乐观锁） |
| 安全 | 登录限流；图片魔数校验与配额；图片限时凭证；CSP 等安全响应头 |

## 目录结构

```
.
├── server/                 共用后台（Node.js 内置 http + 内置 SQLite，零第三方依赖）
│   ├── config.js           端口/密钥/分类/限流与配额常量（支持环境变量）
│   ├── db.js               建表、兼容升级、示例数据、图片归属回填
│   ├── util.js             JWT / 响应 / 读取请求体
│   ├── security.js         会话撤销、认证限流、图片凭证、魔数校验
│   ├── server.js           全部 API 路由 + 静态文件服务 + 安全响应头
│   ├── backup.js           SQLite 在线一致性备份（VACUUM INTO）
│   ├── test-api.js         后台核心测试（30 项）
│   ├── test-web-flow.js    网页版端到端流程测试（22 项）
│   ├── test-sync.js        跨设备同步/幂等/冲突测试（13 项）
│   ├── test-security.js    安全机制验证（17 项）
│   ├── test-rate-limit.js  登录限流测试（独立临时库，2 项）
│   └── data/               运行时生成：SQLite 数据库、上传图片、密钥
├── web/                    网页版（原生 HTML/CSS/JS，由后台同源托管）
│   ├── index.html
│   ├── style.css
│   └── app.js
├── miniprogram/            微信小程序（原生工程，复用同一后台 API）
│   ├── app.js / app.json / app.wxss
│   ├── config.js           后台地址配置（发布前改这里）
│   ├── utils/api.js        统一数据层
│   ├── pages/              概览 / 物品 / 任务 / 我的
│   ├── components/         物品表单 / 任务表单
│   ├── validate.js         本地结构校验（36 项）
│   └── test-contract.js    数据层契约测试（16 项）
├── deploy/                 Docker / Compose / Nginx / systemd 部署配置
├── reference/python-version/ 用户提供的 Python 版完整归档（参考，不参与运行）
└── docs/                   运行部署、测试记录、操作手册、外部依赖清单
```

## 快速开始

```bash
# 1. 启动后台（同时托管网页版，零依赖，无需 npm install）
node server/server.js

# 2. 浏览器打开
#    http://localhost:8787

# 3. 运行测试（另开终端，需后台运行中）
node server/test-api.js
node server/test-web-flow.js
node server/test-sync.js
node server/test-security.js
node server/test-rate-limit.js   # 独立临时库，无需主服务
```

需要 Node.js 18+（本项目在 Node v22 开发，使用其内置 `node:sqlite`；若用 Node 18/20 无内置 sqlite，见 `docs/DEPLOYMENT.md` 的兼容说明）。

## 详细文档

- 运行与部署：`docs/DEPLOYMENT.md`
- 核心测试记录：`docs/TEST_RECORD.md`
- 操作手册：`docs/USER_MANUAL.md`
- 外部依赖与上线前置：`docs/EXTERNAL_DEPENDENCIES.md`
- 演示材料：`docs/DEMO.md`

## 技术选型说明

用户拒绝开启托管云服务后，系统明确返回"走本地实现"（`useLocalImplementation: true`）。因此采用自建后台，同样满足"同一后台 / 同一数据库 / 数据同步 / 用户隔离"，且：

- **零第三方依赖**：Node 内置 HTTP 服务 + 内置 SQLite + 自实现 JWT(HMAC-SHA256) + scrypt 密码哈希，避免 npm 安装失败风险，部署简单。
- **单端口**：后台同时提供 API 和网页静态文件，网页与小程序共用同一 `API_BASE`。
- **安全**：`user_id` 从 token 解析由服务端强制注入，前端无法越权；scrypt 加盐存储密码；服务端会话可即时撤销；认证限流防暴力破解；图片按内容校验魔数、限制单张 2MB / 账号 100MB，访问需登录态或 5 分钟限时凭证；CSP 等安全响应头。
- **融合说明**：v2 起吸收了用户提供的 Python 版（`reference/python-version/`）的安全与部署优点，详见 `docs/MERGE_NOTES.md`。
