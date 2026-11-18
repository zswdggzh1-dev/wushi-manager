# 产品流程与数据结构

## 流程

注册/登录 → 进入物品或Todo → 搜索/筛选 → 新增或编辑 → 后端校验 → 数据库提交 → 刷新列表。退出撤销当前设备会话，其他设备独立会话仍有效。

物品分类固定一级：数码电子、衣物鞋包、家居用品、图书文具、运动户外、证件资料、其他物品。任务分类：个人事务、工作学习、家庭生活、健康运动。分类保持四字，不嵌套。

## 结构

网页（同源HTTP）与原生小程序（wx.request）→ 同一 REST API → SQLite WAL 数据库。SQLite支持个人场景的多设备并发；单机部署，禁止把同一SQLite数据目录放在不可靠网络文件系统上。

| 表 | 主要字段 | 用途 |
| --- | --- | --- |
| users | id, username UNIQUE, salt, password | 随机盐+PBKDF2-HMAC-SHA256，210000次 |
| sessions | token SHA256 PRIMARY KEY, user_id, expires | 服务端会话，原始token不入库 |
| records | id, user_id, kind, body JSON, version, updated_at, deleted | 物品与任务、版本、软删除标记 |
| uploads | id, user_id, mime, body BLOB | 图片与归属 |
| requests | user_id+key PRIMARY KEY, fingerprint, response | 幂等请求去重，与业务写入同事务 |
| attempts | ip, at | 登录/注册每IP每10分钟30次，成功也计数 |

用户归属由服务端会话确定，不接收客户端user_id。读写和图片关联均检查归属。UUID形态随机ID不作为授权机制。所有SQL使用绑定参数。密码、token、图片凭证和请求内容不写入应用访问日志。

## 冲突与重试

新增/编辑/删除携带随机 Idempotency-Key，服务端 BEGIN IMMEDIATE 串行化写事务。相同用户、相同key、相同方法路径及JSON内容返回已保存响应。不同内容复用key返回409。前端仅在未收到明确HTTP结果时保留该请求标识；刷新/关闭页面不持久化重试状态。

PATCH/DELETE 提交已读取的version。服务端比较版本，成功后递增；冲突返回409和current。客户端不会覆盖新版本，保留编辑草稿，用户关闭、刷新、重新确认后提交。批量操作检查每条版本，在一个事务中执行；任何错误都会回滚。删除以tombstone表示，其他设备下次拉取即可移除。同步全量快照避免游标时间戳相同导致漏变更。

## 图片

上传JSON中携带Base64，限制JSON请求4MB、图片2MB。只接受PNG/JPEG/WebP魔数，SVG不接受；不提供服务端转码或恶意图片扫描。原图GET需Bearer会话。小程序image组件和网页列表使用POST签发的5分钟限图片凭证；凭证绑定图片ID、过期时间、有效会话与服务端内存密钥，服务器重启后需刷新重新签发。不能将凭证当公开永久链接。

## 安全与范围

网页采用转义输出、同源API和CSP；无跨域允许头。会话只在网页sessionStorage、微信本地存储中保存，退出会清除。生产必须HTTPS。注册可通过ALLOW_REGISTRATION=0关闭。Nginx代理所有用户会显示为代理IP，因此应用级登录限速按部署实例共享；Nginx配置补充按真实连接IP的限流。不要无校验地信任客户端X-Forwarded-For。
