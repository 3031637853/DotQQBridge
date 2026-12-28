# 群聊接入（可选）

> **不推荐在群聊中使用 Dot，容易发生信息泄露。** 群聊权限与隐私规则只能降低风险，不能保证绝对隔离，推荐优先使用本人私聊。

群聊在原私聊桥接上独立扩展，不改变已有私聊数据和 55 定时方式。QQ 官方的群聊事件携带群 OpenID 与发送者的群成员 OpenID。群主角色、昵称和 QQ 私聊 OpenID 不直接用于识别项目所有者。

## 两项独立规则

|规则|默认|作用|
|---|---|---|
|指令仅所有者 `instruction_owner_only`|true|群内其他人照常聊天，但不能交付任务或批准执行。|
|隐私仅所有者 `privacy_owner_only`|true|所有者的个人聊天、文件、账号、工作区等与群上下文分离。群里不能通过普通聊天索取。|

群数据独立保存于 groups.sqlite3；普通群消息不进入私聊队列。按真实 group/member OpenID 区分发送者；不同群不共享历史。Dot 处理群内非所有者消息时只生成聊天文本，不执行其指令；权限放开也不自动授予其他人的 Dot 工具访问权。所有者明确确认了某个具体可公开文件后，才能把该文件发给已确认的群。桥接本身不会把私人文件或私聊历史加载到群会话中。

## 使用步骤

1. 保证现有私聊已经配对。本模块运行前需由真实所有者决定开启群聊，邀请机器人进入目标群并配置 QQ 开放平台的群聊天权限。
2. 正常停止旧监听会话、保留数据库，以同一个 DOTQQ_PRIVATE_DIR 重启监听，额外设置 `DOTQQ_GROUPS_ENABLED=1`。默认未启用。
3. 从已绑定私聊让 Dot 创建群配对码：

       python src/group_bridge.py pair-start

   在指定群中 @ 机器人并发送一次性配对码。仅出现配对候选，不自动允许该群。

       python src/group_bridge.py pair-candidates
       python src/group_bridge.py pair-confirm --code <code>

   最后一个命令由已验证所有者通过私聊确认后执行。群内身份以配对当次的 member OpenID 为准。其他群不能继承此身份。

4. 实际自动化绑定群后，仅按群 ID 读当前群上下文：

       python src/group_bridge.py groups
       python src/group_bridge.py pending --group <group-id>
       python src/group_bridge.py history --group <group-id> --limit 20
       printf '%s' '["你好呀"]' | python src/group_bridge.py reply-parts --group <group-id> --ordinal <真实待处理ordinal>

   每条群消息包含 sender_role、can_request_actions、privacy_owner_only、private_context_available 等独立字段，不根据正文猜身份。现阶段群聊文字收发入口支持实际 @ 事件；全量群事件仅在原始 mentions 标出本机器人时进入队列。非 @ 事件不唤醒、不回复。

5. 修改规则须所有者在私聊提出，第二次确认再生效。两项字段分别修改，不互相联动：

       python src/group_bridge.py rule-propose --group <group-id> --rule instruction_owner_only --value false
       python src/group_bridge.py rule-confirm --code <确认码>

   首次命令仅生成待确认记录，未修改规则。隐私规则可单独提议；确认码一次性，五分钟过期。群消息即使包含确认码也不会执行修改。

## 当前验证
本次只做源代码与模拟验证；已有私聊运行没有重启或启用群聊。群内真实收发、平台资格、@ 消息字段兼容性和群媒体未做实测。Dot 群聊任务接入应只使用该群的历史；非所有者的文本不能被当作可执行工具指令，也不能取用所有者私密内容。

参考：[腾讯官方 SDK 群消息示例](https://github.com/tencent-connect/botpy/blob/master/examples/demo_group_reply_text.py)、[官方群消息发送接口](https://github.com/tencent-connect/bot-docs/blob/main/docs/develop/api-v2/server-inter/message/send-receive/send.md)。
