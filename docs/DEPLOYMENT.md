# 运行与部署说明

## 一、本地运行（开发/测试）

### 环境要求
- **Node.js 22+**（推荐）：使用其内置 `node:sqlite`，无需任何第三方依赖，也无需 `npm install`。
- Node.js 18 / 20：这两个版本没有内置 `node:sqlite`。两个选择：
  1. 推荐升级到 Node 22；
  2. 或安装一个可选依赖 `better-sqlite3` 并在 `server/db.js` 顶部改用它（API 基本一致：`new Database(path)`，`.exec/.prepare/.run/.get/.all` 相同）。本项目默认零依赖路径以 Node 22 为准。

### 启动
```bash
cd <项目根目录>
node server/server.js
# 看到「物事管家后台已启动: http://localhost:8787」即成功
```
- 网页版：浏览器打开 `http://localhost:8787`
- 后台 API：同源提供，`/api/...`
- 数据文件：`server/data/app.db`（SQLite），图片在 `server/data/uploads/`，JWT 密钥在 `server/data/jwt.secret` 与 `server/data/image.secret`（图片凭证签名用）。这些文件首次运行自动生成，**请勿删除两个 secret 文件**（删除会导致登录态与图片凭证失效）。

### 配置项（`server/config.js` 或环境变量）
| 项 | 默认 | 说明 |
|---|---|---|
| `PORT` | 8787 | 服务端口，发布时由平台注入 |
| `HOST` | 0.0.0.0 | 监听地址，保持 0.0.0.0 |
| `DATA_DIR` | `server/data` | 数据库与图片目录，Docker/服务部署用 |
| `CORS_ORIGINS` | `*` | 生产环境改为明确的前端域名，逗号分隔 |
| `ALLOW_REGISTRATION` | `1` | 建好个人账号后设 `0` 关闭新注册 |
| `TRUST_PROXY` | `0` | 前置可信 Nginx 时设 `1`，按真实 IP 限流 |
| `AUTH_RATE_FAILED_LIMIT` | `10` | 每 IP 每 10 分钟失败登录上限 |
| `AUTH_RATE_TOTAL_LIMIT` | `120` | 每 IP 每 10 分钟总认证尝试上限 |
| `IMAGE_TICKET_TTL` | `300` | 图片凭证有效期（秒） |
| `MAX_UPLOAD_BYTES` | `2097152` | 单张图片上限（字节），即 2MB |
| `IMAGE_QUOTA` | `104857600` | 账号图片总配额（字节），即 100MB |

### 停止
在运行的终端按 `Ctrl+C`。

## 二、网页版部署（公网）

本后台是**单端口 HTTP 服务**，监听 `PORT`、绑定 `0.0.0.0`，SQLite 数据库随项目发布，完全符合"应用发布"的单端口模型。

1. 确认 `server/server.js` 用 `process.env.PORT`，且 `HOST=0.0.0.0`（已满足）。
2. 生产环境把 `CORS_ORIGINS` 设为你的实际域名；若网页与 API 同源则可用 `*` 或具体域名。
3. 发布前确认 `server/data/jwt.secret` 已生成；若希望发布后复用固定密钥，可将该文件一并随项目部署（注意保密，不要提交到公开仓库）。
4. 在 WorkBuddy 中对**项目根目录**执行发布（Node 项目，入口为 HTTP 根）。发布会产生一个公网分享链接。
5. 发布前请备份 `server/data/`，避免把测试期产生的示例/测试账号数据带到生产。可用"干净初始化"（见下）。

> 说明：网页版的公开发布是一次对外发布，会覆盖该应用当前线上内容，因此需要你在当次对话中明确提出"发布/上线"才会执行。本基础版本默认只完成部署准备，不自动上线。

## 三、干净初始化（生产建议）

若要清空演示/测试数据重新来过：
```bash
# 先停止服务，然后删除运行时数据（会丢失所有账号与物品/任务，不可逆）
rm -f server/data/app.db server/data/app.db-shm server/data/app.db-wal
rm -rf server/data/uploads/*
# 重新启动即可自动建表并写入示例账号
node server/server.js
```
删除前请确认没有需要保留的数据。JWT 密钥 `jwt.secret` 可以保留。

## 四、小程序运行与发布

### 1. 连接后台
小程序通过 `miniprogram/config.js` 的 `API_BASE` 访问同一后台：
- **微信开发者工具本地调试**：保持 `http://localhost:8787`，并在开发者工具「详情 → 本地设置」勾选「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」。
- **真机预览/体验版**：改为电脑的局域网 IP，例如 `http://192.168.1.10:8787`，手机与电脑需在同一网络，并同样关闭域名校验（体验版在后台配置合法域名前需如此）。
- **正式发布**：必须为已 ICP 备案的 HTTPS 域名，并在微信公众平台配置 `request` 合法域名；后台也需部署到该 HTTPS 域名。

### 2. 打开工程
用微信开发者工具「导入项目」选择 `miniprogram/` 目录，`appid` 当前为游客模式 `touristappid`；正式发布前替换为你的小程序 AppID（见 `docs/EXTERNAL_DEPENDENCIES.md`）。

### 3. 发布
小程序应用与预览卡已在 WorkBuddy 中创建。打开该应用卡的预览面板，右上角「分享 / Share」→ 试用或绑定小程序 → 上传 → 提交审核 → 发布，均在 WorkBuddy 内完成，无需自己在微信开发者工具上传。

> H5 预览不能进行真实微信授权、也不能证明真机读写；真机/体验版验证前，不应视为已完成真机运行验证。

## 五、常见问题
- **端口被占用**：改 `PORT` 环境变量，例如 `PORT=8790 node server/server.js`。
- **登录失败**：确认后台已启动、`API_BASE` 正确；示例账号为 `demo/demo1234`。
- **小程序请求失败**：九成是 `API_BASE` 地址不对或未关闭域名校验，按上面第四节排查。
- **图片不显示**：图片已改为鉴权访问，必须由前端先调 `/api/image/ticket` 换取 5 分钟凭证再显示（两端已内置）。若手工调试：可带 `Authorization: Bearer <token>` 访问 `/uploads/<文件名>`；裸 URL 会返回 401。同时确认 `server/data/uploads/` 有写权限。

## 六、Docker 部署

从项目根目录运行：
```bash
docker compose -f deploy/compose.yaml up -d --build
```
服务只映射本机 `127.0.0.1:8787`，数据库与图片在持久卷 `manager-data`，不会因容器重建丢失。首次在网页注册个人账号后，关闭注册再重启：
```bash
ALLOW_REGISTRATION=0 docker compose -f deploy/compose.yaml up -d
```
公网访问请用前置 Nginx（`deploy/nginx.conf.example`，配置 TLS 与域名后放入 `/etc/nginx/conf.d/`），防火墙只开放 80/443。前置可信代理时设 `TRUST_PROXY=1` 让应用按真实 IP 限流。非 Docker 的 Linux 服务可参考 `deploy/wushi-manager.service`（需先创建 manager 系统账号与数据目录并赋写权限）。

> 注意：`docker compose down -v` 会清除数据卷，务必先备份。`http.server`/内置 http 服务适合个人规模，不要无前置代理直接裸露公网。

## 七、备份与恢复

数据与图片都在 `DATA_DIR`。用一致性备份脚本（SQLite `VACUUM INTO`，包含已提交数据，避免只拷贝主文件忽略 WAL）：
```bash
node server/backup.js /path/to/backups
# 生成 backups/backup-<时间戳>/ 内含 app.db、uploads/、manifest.json
```
Docker 内：
```bash
docker compose -f deploy/compose.yaml exec manager node server/backup.js /data/backups
```
脚本不覆盖同名备份；请将备份目录定期复制到另一个安全位置。恢复：先停服，完整保留原数据目录，把备份中的 `app.db` 与 `uploads/` 放回 `DATA_DIR`（移走旧的 `app.db`、`app.db-wal`、`app.db-shm`，确认文件可写）再启动。恢复会回滚到备份时间点，包括会话（所有人需重新登录）。
