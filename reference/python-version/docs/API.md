# 接口说明

前缀 `/api`，JSON UTF-8。除health/register/login和限图片凭证GET外，均需 `Authorization: Bearer <token>`。写入 records 的接口还需8至100位字母数字下划线连字符的 `Idempotency-Key`（建议UUID）。成功200，参数400，未登录401，越权图片403，未找到404，冲突409，大小/配额413，限流429。

| 方法 | 路径 | 请求/结果 |
| --- | --- | --- |
| GET | /health | `{ok:true}` |
| POST | /register, /login | `{username,password}` → `{token,username}` |
| GET | /me | username、item_categories、task_categories |
| POST | /logout | 撤销当前会话 |
| GET | /items, /tasks | 当前用户未删除记录数组 |
| GET | /items/:id, /tasks/:id | 单条未删除记录 |
| POST | /items, /tasks | 新增字段 → 带id/version/updated_at/deleted的记录 |
| PATCH | /items/:id, /tasks/:id | `{version,...待改字段}` → 最新记录 |
| DELETE | /items/:id, /tasks/:id | `{version}` → 删除标记记录 |
| POST | /items/batch | `{action:'update'或'delete',entries:[{id,version}],changes:{category,location,status}}` → 记录数组 |
| GET | /sync | `{items:[含删除标记],tasks:[含删除标记]}` |
| POST | /images | `{data:Base64}` → `{image:'/api/images/:id'}` |
| GET | /images/:id | Bearer鉴权返回原图 |
| POST | /images/:id | 签发图片专用凭证 → `{url:带ticket查询串的相对地址}` |
| GET | /images/:id?ticket=... | 无需Bearer的限时限图片访问，退出会话后失效 |

物品字段：name必填1–120字，category固定分类，quantity整数0–1000000（默认1），location≤120字，status为在用/闲置/借出/待处理，notes≤5000字，image为本账号已上传图片路径或空串。

任务字段：name必填，category固定分类，date为ISO日期或空串，priority低/普通/高，notes≤5000字，completed布尔值。服务器不接收跨账号图片关联。

冲突示例：

```json
{"error":"数据已被其他设备修改，请刷新后重新确认","current":{"id":"...","version":2,"name":"其他设备修改的名称","deleted":false}}
```

搜索/筛选在两个客户端对当前账号快照执行；首版未提供服务端分页。批量最多200条；修改字段只允许分类、位置、状态。图片上传本身不支持Idempotency-Key去重，保存记录支持；上传超时重试可能产生未引用图片，计入配额。
