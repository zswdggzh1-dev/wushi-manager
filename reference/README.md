# 参考实现归档：Python 版 personal-manager

本目录完整保留用户提供的 `personal-manager.zip`（Python 标准库 HTTP + SQLite 后端 + 网页 + 原生小程序），共 28 个文件，未做删改。

## 定位

这是**参考归档**，不是当前运行版本。当前正式交付的是工作区根目录的 Node.js 版本（`server/` + `web/` + `miniprogram/`），其安全机制与部署配置已吸收本 Python 版的优点：

| 从 Python 版融合的能力 | 在 Node 版中的实现 |
| --- | --- |
| 服务端会话、token 哈希入库、退出可撤销 | `server/security.js` + `sessions` 表 + `/api/auth/logout` |
| 登录限流（每 IP 30 次 / 10 分钟） | `auth_attempts` 表 + 失败 10 次 / 总 120 次双阈值 |
| 图片魔数校验 + 配额 | `/api/upload` 按内容嗅探 + 2MB/张、100MB/账号 |
| 图片限时凭证（退出即失效） | `/api/image/ticket` + `server/security.js` 票据签名 |
| 幂等请求指纹冲突 | `idempotency.fingerprint` + 409 响应 |
| CSP 等安全响应头 | `server/server.js` 的 `SECURITY_HEADERS` |
| Docker / Nginx / systemd 部署配置 | `deploy/` 目录 |
| SQLite 在线一致性备份 | `server/backup.js`（VACUUM INTO） |

## 原始说明

Python 版自身的运行方式、架构与测试记录见其目录内 `README.md` 与 `docs/`。本机已在 Python 3.13 下实测其 16 项集成测试全部通过。

如需回退到 Python 方案，可直接进入本目录按其 README 启动；但两端前端需要与其后端配套使用，不要混用两套前后端。
