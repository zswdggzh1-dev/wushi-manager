# 部署与外部依赖

## 当前版本定位

本地可运行的个人使用基础版。后端使用标准库ThreadingHTTPServer，不应裸露到公网。Python官方对http.server生产用途有明确限制：https://docs.python.org/3/library/http.server.html 。这里提供Nginx前置、TLS、限流、非root运行及备份配置作为部署准备；高负载、多租户商用部署前应换成熟应用服务器并完成安全与负载验收。

不自动发布网站、不申请微信账号、不购买资源。网页和小程序必须指向同一后台，避免部署两套独立数据库。

## 环境变量

| 名称 | 默认值 | 用途 |
| --- | --- | --- |
| HOST | 127.0.0.1 | 本机监听；局域网用0.0.0.0 |
| PORT | 8000 | HTTP端口 |
| DATA_DIR | 项目下data | SQLite及图片数据目录 |
| ALLOW_REGISTRATION | 1 | 首次注册后建议设0，再重启 |

## Docker

从项目根目录运行：

```sh
docker compose -f deploy/compose.yaml up -d --build
```

服务只映射本机8000，数据库使用持久卷。先在本机网页注册个人账号，然后关闭注册：

```sh
ALLOW_REGISTRATION=0 docker compose -f deploy/compose.yaml up -d
```

配置Nginx示例中的域名与有效TLS证书，放入nginx的http上下文，检查配置后重载。防火墙仅开放80/443，不开放8000。Docker卷不能删除，`docker compose down -v`会清除数据。应用不需要任何云API密钥。

无Docker时使用Python启动；Linux可参考personal-manager.service：先创建manager系统账号、/var/lib/personal-manager并赋予该账号写权限，将项目放入/opt/personal-manager。首次将ALLOW_REGISTRATION设1，完成注册后改回0。安装服务后启动。示例默认关闭注册。

## 备份与恢复

数据和图片全部在一个SQLite数据库。不要只拷贝运行中的主文件而忽略WAL。

```sh
python3 backend/backup.py backups/manager-2026-11-16.sqlite3
```

Docker内可执行：

```sh
docker compose -f deploy/compose.yaml exec manager python3 backend/backup.py /data/backup.sqlite3
```

脚本不覆盖同名备份；定期复制备份到另一个安全位置。恢复时停止服务，将备份改名为manager.sqlite3放入DATA_DIR；先保留旧目录完整备份，移走旧manager.sqlite3、-wal、-shm，确认文件所有者可写，再启动。恢复备份会回滚所有数据与会话，选择备份时应知晓该时间点。

## 微信发布依赖（需用户提供/操作）

| 依赖 | 开发阶段 | 真机/正式发布 |
| --- | --- | --- |
| 微信开发者工具 | 需安装导入原生项目 | 编译、预览、上传、真机测试 |
| 微信小程序AppID与主体 | 配置为开发占位值 | 替换为自己的真实AppID，完成平台要求的认证/审核 |
| 后端主机 | 本机即可 | 用户选择资源；采购、付费前确认 |
| HTTPS域名与证书 | 本机工具调试可临时跳过校验 | 配置证书与request合法域名；图片域名也按微信平台要求配置 |
| 域名备案/小程序备案 | 不阻碍代码开发 | 依据部署地区及平台要求办理 |
| 隐私指引与相册相机授权 | 代码有授权失败提示 | 在微信后台如实声明实际数据处理并完成验收 |

采用自有账号密码登录，不依赖wx.login，不需要AppSecret。后续若接微信身份登录，应在服务端交换code并设计账号绑定流程，不能直接替换现有登录而造成两端账号分裂。

参考：微信网络文档 https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html ，微信选择媒体文档 https://developers.weixin.qq.com/miniprogram/dev/api/media/video/wx.chooseMedia.html 。本次环境未能读取微信官方站点页面，发布前应以开发者工具及当前平台提示核对配置。

## 尚需完成的环境验收

微信开发者工具编译、真实AppID体验版、手机上传图片权限和域名校验、浏览器完整操作、TLS反向代理、备份恢复演练。已提供代码和步骤，未宣称公网部署或微信审核通过。
