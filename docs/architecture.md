# 架构与数据

    QQ 官方 Bot
       │ HTTPS 鉴权 + WebSocket / 心跳 / RESUME
       ▼
    bridge.py listen （绑定账号过滤）
       │ SQLite 单事务：写入消息ID + session/seq
       ▼
    持久 Inbox（pending） ─────► 55 检查 / Dot 决策
       ▲                            │
       │                            ├── chat-policy.json（确认过的偏好）
       │                            └── history（按需上下文）
       │                                   │
       └── outbox / outbox_parts ◄── reserve / reply-parts
                 │ 官方 HTTPS API
                 ▼
          本人 QQ 私聊，发送回执入历史

- Gateway：仅 C2C，固定官方域名，事件 author.user_openid 必须与已验证 binding 一致；群、其他账号过滤，新图片事件保存数量及允许的官方附件 URL 元数据，旧事件只有数量。
- SQLite：WAL + synchronous=FULL，messages.id UNIQUE。同一事务保存 seq 和消息；会话失效或新会话记录 possible_gap。
- 收件排序：按持久化 ordinal，不假设所有平台事件已投递。
- Outbox：BEGIN IMMEDIATE 将待回复 ordinal 标记 reserved，阻止并发重复发送。HTTP接受且有消息ID才标已答。超时未知留 uncertain/reserved，4xx明确拒绝留 failed，人工核查。
- 多气泡：各段单独状态和历史。全部 accepted 后原消息 answered。中途失败停止，已接受段保留，余下取消。
- 主动消息：主人明确授权的本人通知，notify-parts 独立归档。不是发送心跳或无意义通知。
- 媒体：media_outbox 记录SHA256、文件名、状态和回执，仅允许明确批准的小文件；表情素材的定向授权才可从私有表情库发送。

|状态|含义|
|---|---|
|pending|已入库，等待处理|
|reserved|已预留，可能还未发出或进程中断|
|answered|所需回复段均被QQ接受|
|sent|回复或主动通知被QQ接受|
|failed|明确拒绝|
|uncertain|结果无法确认，不盲目重发|

这不是分布式严格 exactly-once 保证，保守停发是为了降低重复风险。本项目不假设后台进程常驻，不自动查询未投递的QQ历史。

表情库：收图 → Dot 实际查看 → sticker/ordinary/unknown → 确认表情时按 SHA256 去重保存，必填场景标签与文字备注；普通图不进入表情库。按备注检索素材。

可选群聊模块 src/group_bridge.py，与私聊使用同一个网关连接、独立 groups.sqlite3。按 group_openid 路由、member_openid 区分发送者。指令和隐私规则分开；私聊确认后才更新。群状态先单独持久化，再更新网关进度，重复投递按群+消息 ID 去重。
