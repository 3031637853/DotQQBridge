# Sites 合成唤醒探针

完整部署步骤、故障排查、安全边界与真实验收看 [主手册](../../docs/sites-mcp-events.md)。

- owner-only Site + D1 + MCP 2.0 Events；随机 UUID 合成，不含真实 QQ 收发。
- 本地 Node 24：node --test tests/probe.test.mjs（9项）；sh scripts/build.sh（仅本地 manifest/artifact）。测试是模拟传输，不是实际部署或消息。
- 通过官方 Sites 原生注册、源码流程、D1 migration 以及私有 publish。hosting.template.json 不带 project_id，必须使用自己的真实 ID。不提供实际部署档案或密钥。
- 默认无官方合成出站许可，主人同意后按主手册配置 PROBE_OFFICIAL_PUBLIC_FETCH=synthetic-only 和新的 PROBE_STATE_KEY native secret。DNS 预检加托管公网目标阻断，不等于应用层 IP pinning；不要扩展到任意主机或真实数据。
- 一次真实合成唤醒已通过，第二次连续事件只见 HTTP 200。原 55 不停止；真实 QQ 入口及可靠运行仍待另行验证。
