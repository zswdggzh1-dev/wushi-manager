# 融合说明：Node.js 版 + Python 版优点

用户提供了独立的 Python 方案（`personal-manager.zip`，已归档到 `reference/python-version/`）。经对比与实测，选择**保留已交付的 Node.js 版本作为正式版，并把 Python 版更强的安全机制与部署配置移植过来**。

## 对比结论（移植前实测）

| 维度 | Node.js 版（保留） | Python 版（融合其优点） |
|---|---|---|
| 后端 | Node22 内置 http + node:sqlite，JWT + scrypt | Python 标准库 + SQLite，PBKDF2 + 服务端会话 |
| 安全机制 | 隔离 / 幂等 / 乐观锁 | 额外有：会话撤销、登录限流、图片凭证、魔数校验、配额、CSP |
| 测试 | 114 项 | 16 项集成测试（本机 3.13 实测全通过） |
| 部署 | 本地启动脚本 | Docker / Nginx / systemd / 备份脚本齐全 |

两者都是完整可运行实现。保留 Node 版是因为它测试覆盖更全、小程序多页面结构更完整、且已有预览应用卡；移植 Python 版优点补足其安全与部署短板。

## 已融合的能力

| 能力 | 实现位置 | 验证 |
|---|---|---|
| 服务端会话 + 退出即时撤销 | `server/security.js`、`sessions` 表、`/api/auth/logout` | `test-security.js` |
| 登录限流（失败 10 次 / 总 120 次每 10 分钟） | `auth_attempts` 表、`authGuard()` | 实测第 10 次失败后返回 429 |
| 图片魔数校验（拒 SVG/伪装文件） | `sniffImageExt()` | `test-security.js` |
| 图片配额（2MB/张、100MB/账号） | `/api/upload` | `test-security.js` + 配额逻辑 |
| 图片限时凭证（5 分钟、退出失效、按归属签发） | `/api/image/ticket`、`verifyTicketQuery()` | `test-security.js` |
| 幂等请求指纹冲突（同键不同内容 409） | `idempotency.fingerprint` | `test-security.js` |
| CSP / nosniff / no-referrer / no-store | `SECURITY_HEADERS` | `test-security.js` + `test-web-flow.js` |
| Docker / Compose / Nginx / systemd | `deploy/` | 配置提供，未在本环境实际部署 |
| SQLite 在线一致性备份 | `server/backup.js` | 本机实测生成一致快照 |

## 行为变化（需注意）

1. **图片不能再通过裸 URL 访问**。两端前端已改为先调 `/api/image/ticket` 换取 5 分钟凭证，再显示图片。这是安全增强，旧版本直接访问 `/uploads/...` 的用法会返回 401。
2. **退出登录后旧 token 立即失效**（此前 JWT 需等自然过期）。多端登录互不影响，各自会话独立。
3. **单张图片上限从 6MB 降为 2MB**，账号总配额 100MB，与 Python 版一致。
4. **升级兼容**：旧数据库会自动补建新表与字段，并把早期直接落盘的图片按文件名前缀回填归属，无需手工迁移。

## 环境变量（新增）

| 变量 | 默认 | 用途 |
|---|---|---|
| `DATA_DIR` | `server/data` | 数据库与图片目录，Docker/服务部署用 |
| `ALLOW_REGISTRATION` | `1` | 注册开关，个人账号建好后设 `0` |
| `TRUST_PROXY` | `0` | 前置可信 Nginx 时设 `1`，按真实 IP 限流 |
| `AUTH_RATE_FAILED_LIMIT` | `10` | 每 IP 每 10 分钟失败次数上限 |
| `AUTH_RATE_TOTAL_LIMIT` | `120` | 每 IP 每 10 分钟总尝试上限 |
| `IMAGE_TICKET_TTL` | `300` | 图片凭证有效期（秒） |
| `MAX_UPLOAD_BYTES` | `2097152` | 单张图片字节上限 |
| `IMAGE_QUOTA` | `104857600` | 账号图片总配额（字节） |

## 不改动的部分

物品 / 任务的数据结构和 API 路径、前端字段、小程序页面结构、示例数据规则均保持不变；此前 114 项测试继续通过（其中网页流程测试的"图片裸 URL 可访问"断言已更新为验证新的鉴权机制）。
