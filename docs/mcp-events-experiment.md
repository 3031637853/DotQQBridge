# 旧 Tunnel MCP Events 实验（已经停止）

**后续进展：** 已在另一路线的官方 Sites 托管环境完成合成事件实际唤醒。请使用 [Sites MCP Events 实测与部署指南](sites-mcp-events.md)，本页仅保留旧 Tunnel 历史，不代表新路线不可行。

目的：QQ 新消息真正唤醒同一只 Dot。QQ→本机队列→签名HTTPS事件回调→Dot；Dot→Secure MCP Tunnel→本机MCP读取/回复。

- [MCP Events 官方文档](https://developers.openai.com/plugins/build/mcp-events)
- [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
- [添加自定义 MCP Server](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
- [QQ 官方 Node SDK](https://github.com/tencent-connect/qqbot-nodejs/blob/main/USAGE.md)
- [参考开源实现](https://github.com/Arcueid77/dot-qq-bridge)，只读源码参考，未执行第三方程序。

|步骤|实际结果|
|---|---|
|官方 tunnel-client 0.0.23|官方下载SHA256验证，version/doctor 成功|
|私有 Tunnel|受限 runtime key 的 metadata、protocol HTTP200，readyz 200|
|stdio MCP|真实队列状态读取，用户建私有插件并授权，qq_status 实际成功|
|工作区关联|初始拒绝，检查 workspace_ids 为空，用户关联后插件通过|
|localhost HTTP MCP|同电脑HTTP server+官方 Tunnel，discover 200、readyz 200，实际 qq_status 通过|
|events/subscribe|stdio初试超时；换localhost HTTP后收到真实订阅请求|
|回调验证|签名验证 POST 返回403，平台取消，0活跃订阅；没实现自动唤醒|

403确切根因没有证实。云电脑直接 DNS 不可用，经过环境代理实际 OpenAI API 可达。不得绕过网络限制，不保证代理长期回调性能。生产需要支持 HTTPS、验证签名、核验公开地址与禁止重定向。

14:01主人明确放弃此路线并改用55；不再重启 Tunnel、插件调用或订阅。账户私人隧道/插件未擅自删除。实验保留离线、无凭据代码与测试，不含实际密钥、Tunnel ID、回调 URL、账号或用户消息；不带生产启动配置。
