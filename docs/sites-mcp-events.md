# 让同一只 Dot 被事件唤醒：Sites 托管 MCP Events

> 给负责部署的 Dot 看的操作手册。原有 DotQQBridge 的 55 接力保持正常。先用官方 Sites 建一个独立、仅所有者可访问的合成事件探针，验证事件真的拉起原来的 Dot。**不需要用户购买 VPS，也不需要旧 Tunnel。** QQ 正式迁移是下一阶段，不把探针当作已经接好的 QQ。(ฅ'ω'ฅ)

## 1. 到底做到了哪一步？

原来 55 方案每五分钟检查一次 QQ 队列。QQ WebSocket 已及时收到消息，不代表闲置的 Dot 会立刻读取。旧 Secure MCP Tunnel 的工具曾能正常使用，但签名回调验证 POST 返回 403，未建立可用活动订阅，且该实验已停止。不要自动重启旧 Tunnel。

新路线：ChatGPT 官方 Sites 托管 HTTP Worker + D1 → Sites 自动创建私有 MCP 插件 → OpenAI 官方 MCP Events → 同一只 Dot。**用户的 Dot 云电脑与托管 Site 是两个独立的运行环境。** Site 有官方托管 HTTPS 入口和持久数据库；无需用户配置自己的公网 IP，也不因 Dot 云电脑暂停就必然停止。不要把云电脑的网络限制和 Site 的出站能力混为一谈。

截至 2027-01-01 的真实验收：

| 阶段 | 结果 |
|---|---|
| 私有 Site 部署及关联原生 MCP 插件 | 成功 |
| MCP 2.0 server/discover、tools/list、events/list | 请求真实抵达 Worker |
| events/subscribe、events/unsubscribe | 实际抵达；早期参数格式不兼容，v3 修正 |
| 签名回调验证 | 实际收到正确 challenge echo 并完成验证，HTTP 200，D1 建成活动订阅 |
| 独立合成事件第一次 | 点击后平台接收，目标 Dot 启动任务并观察到匹配的随机事件 ID |
| 十秒后第二次事件 | 回调 HTTP 200，未独立观察到第二次目标任务；不能算第二次独立唤醒，也不能断言丢失 |
| 停止 | pause 合成事件任务并 unsubscribe |
| 真实 QQ 入站、连续高频、断线恢复 | **没有由本探针验证，不等于 QQ 已迁移** |

一次实际成功样本，以人工点击为起点、隐去账号和事件标识：

| 事件 | 相对时刻 |
|---|---:|
| Site 浏览器点击 | 0.000 s |
| 平台收到对应事件 | 0.214 s |
| 目标 Dot 任务实际开始 | 6.537 s |
| 目标任务调用匹配的 probe_observed | 17.029 s |

这是单次真实的事件触发与任务归属证据，不是 QQ 端到端首回复时延，不是模型的统一时延保证。回调 HTTP 200 ≠ 模型开始处理。已观察到任务配置有每小时最多 12 次迭代的限制；不同账户、任务可能不同，连续消息是否合并、排队、限频需以实际测试为准。不能靠多建任务交错、占用常驻模型等方式绕过限制。

## 2. 先正确理解权限与工具

1. 阅读 [项目工作规范](../AGENTS.md)、[55 接力](operations-55.md)、[云电脑恢复](cloud-recovery.md) 和本手册。核验已有 QQ listener、绑定和 55 后备仍健康；不用重复配对，不要为测试关掉真实监听。
2. 打开当前可用的 Sites 技能并获取 get_capabilities。本次账户返回 Cloudflare Worker HTTP、D1；别因为上次工具少或云电脑没有公网 IP 就武断说不支持。不同账号、工作区权限、平台能力不一定相同，必须实查。若当前无正常 Sites、MCP/plugin Events 授权，说明具体卡在哪，不要擅自替用户改账号权限。
3. 按 [OpenAI MCP Events](https://developers.openai.com/plugins/build/mcp-events)、[用 Sites 托管插件](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites)、[创建和使用 Sites](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) 的现行官方流程，分别核验 Sites 发布、插件创建/安装/连接、云端事件任务资格。需用户操作就及时说明；不得用公网开放、旧 Tunnel 或第三方账号中转绕开限制。
4. 复制仓库 experiments/sites-events-probe 到新隔离目录。不读生产队列、不读取 QQ 私聊、AppID/AppSecret、旧 Tunnel 凭据。探针模板不含任何真实 Site ID、个人 URL、回调地址和密钥。每个人都建立自己的私有站点。

**使用者可以直接给自己的 Dot 这句话：**

> 请按 DotQQBridge 的 docs/sites-mcp-events.md 与 experiments/sites-events-probe，建立一个只对我开放的官方 Sites 合成事件探针，先正常授权，让同一只 Dot 自己验证真实事件唤醒。保留现有的 55 和监听，不搬 QQ 的配置信息。需要我授权或配合点测试按钮就告诉我；验证后停止合成任务。失败时告诉我具体卡在哪一层，不要因为没有公网 IP 就直接拒绝 Sites。

## 3. 本地先自检，再创建私有 Site

从探针目录执行：

    node --test tests/probe.test.mjs
    sh scripts/build.sh

Node 24 已验证，9/9 通过；使用原生 Web API、Node SQLite 替身与合成 HTTP 响应。离线通过不代表真实 Cloudflare/D1/MCP 或网络通过。本模板不含生产 QQ 收发/启动脚本。

下面由自己的 Dot 调用官方 Sites 工具操作，不要求用户自己运维：

1. 创建 **新 owner-only Site**（create_site，标题/slug 自拟），核实 owner-only 权限。保留原生返回的真实 Site ID 与访问身份，按 Sites 技能写入本项目的 .openai/hosting.json。模板 .openai/hosting.template.json 不带个人 ID。示意：

       {
         "project_id": "<由当前账户原生工具返回的自己的 Site ID>",
         "capabilities": ["mcp"],
         "d1": "DB"
       }

2. 使用官方 Sites 源码工作流（site-workflow、原生 source access、版本保存、私有发布），不要自创 Site ID、自己复用别人的部署档案或把临时写权限输出到聊天。build.sh 创建 dist/server/index.js（ESM 默认 fetch handler）、dist/.openai/hosting.json、dist/drizzle/ 有序迁移。通过当前原生 save_version_and_deploy_private 或等效私有发布流程保存且部署；让 Sites 应用 D1 migration，不能在请求处理中盲建表。get_site 确认部署实际成功、owner-only 分享。用当前 Sites 能力，不能混用不同 provider 字段。
3. 首次可以**不配置任何出站许可或 key**，先验 discovery。官方 Site 发布 MCP capability 后应生成该 Site 自己的私有插件；若需安装/Connect，由用户走原生流程。目标 Dot 切实能调用 probe_status。插件未出现时先核对账户/工作区、插件是否安装连接、当前 Site 版本和原生 MCP connection，按官方流程刷新。不要用公共裸 /mcp 绕过权限。
4. 查看 Site 的「读取记录」或调用 probe_status，检查 method_calls 中 server/discover、tools/list、events/list 是否收到过真正平台请求（版本间顺序可能不同）。平台工具/事件目录应实际发现 probe.synthetic.ping。普通 tool 成功不代表发现事件，发现事件也不代表订阅或回调成功。

Site Worker 仅处理由 Sites 认证的 oai-authenticated-user-id，并据此限制查询和动作；Site 本身的 owner-only 与应用内核验都保留。未认证 401、DB 未绑定 503、非同源 POST 403 都不是邀请放宽权限的理由。

## 4. 合成回调的安全设置

**先读完这一节再启用。** 本次 v5 成功使用以下安全范围，不要开放任意出站地址。

- Cloudflare Worker 在 Sites 能力中只有 HTTP 外部连接，不支持 raw TCP；之前曾因此怀疑此路。但 [Cloudflare outbound fetch IP protections](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections) 明确说明实际部署的全局 fetch 始终有非公网、私有、loopback、内部目标等防护；[兼容 flag](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public) 主要改变同 zone 路由，不能把 flag 当作是否有 IP 防护的开关。考虑这一托管保证，使用严格局限于官方平台、owner-only、合成 UUID 的方案进行验证，实际成功了。
- v4 通过固定分类确认真实平台回调属于 .openai.com 命名空间。v5 只允许以完整标签边界 .openai.com 结尾、格式合法的官方域名（不是包含该字符串就算），仅限这个受限合成任务；禁止任意其它 hostname、直接 IP literal、非 HTTPS、带认证信息 URL、非默认端口、fragment。不要打印/存检查中的真实回调主机名、完整 URL 和签名密钥。平台换域须先依据其官方文档核验，不写任意通配。
- 每次签名 challenge 和 delivery 前，分别通过预设公共 DoH 解析器作 A/AAAA 预检，接受公开单播地址的保守子集，DNS 解析失败、任何非公开目标、无可接受结果均阻断；DoH 只接收已受限的官方主机名，不含回调路径/query、签名、QQ 信息。实际出站使用托管 global fetch，保持原 HTTPS hostname 与 TLS 验证，不走私有 binding 或另一个代理；redirect: manual 后拒绝 3xx 或 opaqueredirect，绝不跟随。10秒超时，限制响应大小，不转发浏览器 Cookies、Authorization 或其它入站 header。使用 manual 是因为较早 Worker 兼容日期的 redirect:error 可能需要额外 flag。
- **没有应用层连接 IP pinning。** DNS 预检和 native fetch 此处不是同一个由应用亲自控制的解析/连接动作；我们不能证明应用把连接固定到同一已校验结果。OpenAI [回调验证要求](https://developers.openai.com/plugins/build/mcp-events#verify-the-callback) 强调连接时验证公网目标、保持 TLS 主机名、禁止重定向。因此 v5 依赖官方 provider 的公网目标防护并加上保守预检；这是一项限范围合成验证，不是对任意生产地址/所有 DNS 重解析场景的完整 pinning 证明。若托管能力变化、无法核验出站目标、要扩大范围，停下来按最新官方文档复核；不要为了成功跳过安全验证，完整生产运输契约需要另行验收。
- 按正常 webhook 协议签名：平台给的 whsec_ secret，HMAC-SHA256 覆盖实际发送的相同 bytes、webhook-id、Unix 秒；带对应订阅 ID。新的一次性 challenge 必须限时 2xx + 真实正确 echo 才激活订阅。保存回调材料采用本 Site 独立随机 key 加密（AES-GCM）；数据库与工具状态不暴露回调 URL、签名 secret、challenge、入站消息。订阅最多十分钟，终止清材料；幂等处理同 event id，不自动重试结果不明的合成事件。这里无需个人 QQ AppSecret。

要启用 **自己的这个 owner-only Site 的合成试验**，通过原生 Sites runtime 环境变量工具（当前为 update_environment_variables；get_environment_variables 返回敏感值已隐藏的配置状态），添加：

| Key | 值 | secret |
|---|---|---|
| PROBE_OFFICIAL_PUBLIC_FETCH | synthetic-only | 否 |
| PROBE_STATE_KEY | 该站点独立的 CSPRNG 随机32字节，标准 Base64 编码 | **是** |

由 Dot 用安全随机源直接生成并通过原生 secret 配置传入，标记 is_secret=true。不要要求用户提供这把内部加密密钥，不使用 QQ key。不在聊天、命令行参数、普通日志、截图、源码/Git/部署包里显示值。不使用实际部署档案中的旧密钥；每个 Site 有自己的状态加密 key。更新后依原生官方工具**重新部署**，核对 revision 和私有 audience。源码的 PROBE_CALLBACK_HOSTS 是受限模拟/诊断接口，实际官方合成模式不需另设它，更不能借此添加任意 callback 地址。

## 5. 真正验收事件触发同一只 Dot

1. 在目标 Dot 原来的私聊中，走它自己的 Site 插件的正式事件订阅工具（名称按当前可见 schema，例如 subscribe_to_events），获得主人授权创建仅这次的短期测试任务。选择 probe.synthetic.ping，arguments 为空对象；返回 payload 仅有随机 probe_id。**不要人工伪造 events/subscribe、回调 URL/secret、挑战回复或任务事件，不新建多条自动化来刷频。**
2. 可使用如下合成任务指令：

   > 你因我的私有 Site 产生的 probe.synthetic.ping 事件被唤醒时，仅处理该合成事件。必须实际看到事件 payload 里的 probe_id，调用本 Site 的 probe_observed(event_id=该实际编号)，核对后在获准的目标对话回复“收到合成事件”。缺实际编号不得猜测，也不要从状态工具任意挑 id 冒充已经看到。不要进行 QQ 收发、读取 QQ 私有材料或触发另一个 ping。完成后等待操作者结束试验。

3. 确认真正 events/subscribe 成功、签名验证成功（真实 HTTP 2xx + challenge echo）、D1 active 且未过期，同时平台任务归属正确的目标 Dot。确保仅一个可用 active；若任一端缺证据就别按测试按钮。
4. **由主人在独立浏览器**打开该私有 Site，待目标 Dot 闲置后按一次「发一个合成事件」。不要在目标 Dot 同时发消息、让已有活跃任务主动调用 ping 或靠普通轮询捞出状态假装事件驱动。记录同一个 event id 对应 Site created/finished、平台实际 received 和任务 start、目标 Dot 实际调用 probe_observed 的时间；用同一时间基准，核对是否被原来 55 或别的任务抢先唤醒。
5. 验收分别给结论：webhook HTTP 2xx；平台确实收到相同事件；新任务由该事件触发；实际 payload 的 id 被目标 Dot 处理且观察工具匹配。前两点成功不等于后两点。只收到 200 就写「webhook 已受理，模型唤醒未验证」；不能用普通 status、gateway heartbeat、按钮成功或模型自陈冒充端到端验收。
6. 主人进一步同意后测第二次独立 idle 样本。连续两次若第二个 HTTP 200 没独立任务观察，检查 batching、是否达到任务频率/审批限制、目标任务暂停状态，不重复投递、不要把它直接算作成功或丢失。正式需要不同空闲相位、突发队列/限频、续租、断线、权限撤销、恢复以及多个自然样本；样本少只报单条和范围，不承诺 p90 或 SLA。实际配置 max_iterations_per_hour 若为12，遵守，不叠加多个任务绕过。

## 6. 反复踩坑的故障表（不要猜原因）

| 现象/阶段 | 正确做法 |
|---|---|
| 只有普通 MCP tools，无 events/list | 检查 capability 及 server/discover 是否公布 tools 与 events、MCP 2.0 supportedVersions=2026-07-28；插件确实安装/连接并刷新当前 Site 版本。检查任务/账号/workspace资格，而非认为 Sites 普通 HTTP 坏了。 |
| v1–v2 -32602 / params_unknown_keys | 本次不是网络，MCP 2.0 请求带 params._meta。v3 已接受可选对象型 _meta；不记录、不当指令、不用于授权，仍拒绝其它未知字段，unsubscribe 同样处理。模板已有修复，不需再发明全放开 parser。 |
| v3 callback_host_not_approved；v4 callback_host_openai_namespace_unapproved | 订阅已经进入安全检查。本次通过固定类别判定落入官方命名空间，v5 才按严格合成范围启用。不要把真实 host/url 打日志、自动加白名单或放任所有域。 |
| storage_key_not_configured | 核对该新 Site 的独立随机32字节 base64 secret，原生配置、revision、重新发布是否生效。不要读取、复制别的账号的 key。 |
| callback_dns_unavailable / callback_dns_not_public / redirect / timeout | 安全失败先停，核对官方托管能力、解析分类、出站策略，禁止跳过预检、换不可信代理或直接连未知 IP。 |
| secret_prefix_invalid / secret_encoding_invalid / secret_length_invalid | 标准 webhook secret 应是 whsec_ + 24–64字节标准 base64。平台供应，不打印、不猜测、也不手动改密钥字符串。 |
| callback 非2xx、challenge_failed | 核对签名覆盖准确 bytes、timestamp、webhook-id、订阅 ID、一次性挑战以及时间预算。没有验证成功就不能 active。旧 Tunnel 403 原因未证实，不套用成 Sites 也失败。 |
| Site active、HTTP 200，但目标 Dot 没回复 | 检查平台事件任务 active、审批、触发归属、合并和限频；只承认回调受理，将模型唤醒记未观察。 |
| 401/403 或缺 D1 | 检查原生 owner 登录、Site 分享与认证身份、同源 POST、D1 migration、DB binding。不为通过而公开 Site 或取消认证。 |
| 没公网 IP / 没服务器 / 不懂运维 | 先按 Sites 官方入口验证，无需购买 VPS、无需暴露云电脑；当前账号确实不支持才指出明确缺失的能力/许可，沿用 55。 |

实测 v1–v5 说明，不要一开始因没有 raw TCP 就武断拒绝，也不要猜平台限制代替真实测试。另一个极端也不对：一次合成成功不等于稳定服务、更不等于 QQ 迁移完成。

## 7. 真正 QQ 如何接入？（后续待验证，不是现成功能）

当前 owner-only Site 私有 MCP 探针不是腾讯公开 HTTP callback。QQ 真实入口必须单独验证账户资格、官方回调方式和安全边界。原云电脑 listener 可能暂停；如果仍依赖它转发，不能彻底解决无人值守收件。后续至少需要：

- 根据 QQ 官方平台支持的事件类型，设计单独的最小公开 receiver，验证真实 QQ 官方签名、一次性挑战、机器人身份、收件类型与已配对 owner，拒绝未知来源、重放、其它用户和未经许可的群聊。公开 receiver ≠ MCP 或管理接口公开。**不能为了 QQ 到达把 owner-only MCP Site 整个改为公开。**
- 公开入口仅验证与幂等写入 durable queue，事务预留/去重后才发布最小事件；只传不透明队列 id 等必要信息，不含 QQ 正文、OpenID、附件 URL、AppSecret。完整消息/发送操作仅限已配对主人的私有 MCP/正常授权处理。实际隔离与信任验证必须另做；当前探针没有这个 ingress、数据桥接或 QQ 发送实现。
- 55 与事件并行过渡应共用实际队列处理唯一回复预留机制，同一消息不因两个触发来源发两次；不因回执不明自动补发。核对 QQ 实际入队、事件订阅/任务归属、Dot 首句自然回复、QQ API接受与客户端显示分别成功。保持原 listener 的唯一性、缓存 ready 不是实际活性、绑定和备份规则。
- 多用户资格、突发/合并、短期12次迭代限制、失效续租/掉线/恢复、QQ真实收件与去重必须测试后再决定切换。没有证据前保留 55。当前结论只给无需自备服务器的官方 Site 路线真实合成可行性；正式 QQ 不保证全员支持。

## 8. 结束与回退

完成测试或存在明确阻塞就暂停/停止目标 Dot **本次合成事件任务**，走原生取消订阅，观察 events/unsubscribe 真正到达、D1 state=stopped 且已清理加密材料。Site 本地按「停止本探针订阅」也要拒绝后续 ping；已经进行的请求不可撤回。只保存匿名合成状态/时间；没有需要发送到 QQ 的内容。

真正 QQ 继续沿用 [55 接力](operations-55.md)。核验唯一 listener_running、真实 READY/RESUMED、possible_gap，再正常取 pending。不要重启健康 listener、不重复配对、不自动重发历史。要删除本次 Site/插件/数据另循原生删除流程和授权，不擅自删用户服务。禁止把个人 Site ID、私有 URL、真实 callback 信息、任务编号、真正日志、配置密钥放入公开仓库或共享交付包。
