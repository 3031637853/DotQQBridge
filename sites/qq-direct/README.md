# DotQQBridge 私有 Sites 固定模板

从 [Dot 安装指南](../../docs/dot-install-guide.md) 开始，先审查本目录完整源码，再注册自己 owner-only Sites 并写入真实 project_id。当前模板不关联作者的真实账户、机器人或站点，也不含凭据。不要公开部署，不要把任何 QQ 密钥放入 HTML、Git 或普通日志。

- worker/index.js：私有状态页面、MCP 鉴权及严格接口
- worker/hold.mjs：单会话租约、HMAC nonce、防重放、消息ID账本、原子回复、私有历史
- worker/gateway.mjs：QQ 实时 WebSocket、心跳、恢复、原始 timestamp
- worker/probe.mjs：仅私有事件协议和受控通知
- drizzle：版本化数据库迁移，既有历史兼容，正式模式默认 paused

```sh
node scripts/build.mjs
node --test tests/*.test.mjs
```

生成的 dist/ 是构建结果，请勿提交；正式新站需要经用户同意后以支持的 Sites 工具部署，并从 owner-only 访问、伪造身份拒绝、真实绑定、暂停对账、单会话正常连接、事件/55竞争仅一条回复及发送时间记录逐项验收。配套云电脑客户端在 `../../src/hold_client.py`；普通浏览器打开首页只用于看护，不能替代实际签名 HTTP 流。

完整上线前安全验证与历史恢复边界见 [Sites 直连说明](../../docs/sites-mcp-events.md)。
