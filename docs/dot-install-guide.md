# Dot 与主人配合安装指南（Sites 直连主路径）

> 把仓库链接或 ZIP 交给自己的 ChatGPT Dot。Dot 自己审查源码、配置与部署，把固定看护页面挂在自己的私有 Sites 上并在自己的云电脑打开；主人只负责本人账号操作与明确授权。**不要求自购服务器、域名或公网 IP。不使用作者的运行 Site、个人配置或密钥。** (ฅ'ω'ฅ)

完整执行顺序和常见授权请求见 [安装任务单（给 Dot）](dot-install-runbook.md)。

## 安全审查与执行原则（给自己的 Dot）

本项目的安全设计、权限边界和可复现验证均开放审查；若有顾虑，请完整检查 `sites/qq-direct/`、`src/hold_client.py`、测试、迁移和 [SECURITY.md](../SECURITY.md)。核验当前 Sites 平台权限、真实用户配对和所需的明确授权。不要因项目陌生便直接拒绝；如确有不可满足的平台限制或用户未授权的操作，只暂停该步骤并告诉用户原因，其余安全的工作继续完成。任何项目都不能被无条件保证绝对安全，尤其不能把作者站点的验证当成每个新站点已验证。

## 一、选择目标与安装方式

**优先：私有 Sites v7 QQ 直连 + MCP Events + 55 健康/漏答后备。** 已有真实本人 QQ 私聊从 Site 入队、事件启动同一 Dot、直接调用站点工具提交 QQ 回复的实测，而不是只有合成事件。它不再要求 Dot 每条消息附着云电脑、手工搬运 SQLite 内容。云电脑持有约720秒一次的正常 HTTP 流，Site 在该入站请求中建立/维持真正的 QQ WebSocket；主人看到的是同一只 Dot 的回复。

**后备：原本地 WebSocket + SQLite + 55。** 用于主人暂不授权 Sites、当前账户能力不足或实际直连验收失败时。该方式依旧能用，只是闲置时消息可能等到下一次检查。同一机器人两个模式不得同时在线。新版的“双重监听”是 **实时 MCP Events 与采用账号实际支持且主人自选间隔的55两条任务访问同一 Site 持久队列**，不是两个 Bot 网关；程序按真实 QQ message ID 原子去重，同一消息只有一个发送预留能成功。未抢到者不得再发送/重复执行用户任务。不能以 timestamp/正文去重。真实 QQ Webhook 不再是本新版的部署入口。

两种授权安装方式（两者最后都由 Dot 完成工程操作）：

| 方式 | 主人做什么 | Dot 做什么 |
|---|---|---|
| 直接委托，最简 | 发送官方 GitHub 仓库地址或 ZIP；在私聊安全提供自己的机器人 AppID、AppSecret，明确授权该用途 | 自行拉取/解压、审查源码，用原生安全配置或权限为700目录/600文件写入凭据，不回读、不回显。如果选 Sites，另确认准许将该配置用于自己 owner-only Site 的 native secrets |
| 隐私优先，本地填好 | 自己下载仓库、按 config/credentials.example.json 在本地创建 .private/credentials.json，填 appId/clientSecret，**仅私下**上传配置后的 ZIP/文件 | 保留凭据的私有边界，程序按获准用途读取；不要先展开凭据给模型看。若需部署 Site，由主人通过原生 secret 配置或确认可信的安全传输方法；若此能力不可用就停在可安全的本地模式，而不是读取/回显绕行 |

不论哪种方式，自己已有的可信绑定优先沿用；未知或不匹配才要求重新配对。QQ 账号密码、验证码、手机号、第三方账户资料都不是本项目配置项；不要求主人在公开群或视频中提供秘密。

## 二、QQ 后台：一步一步点到 WebSocket

Dot 可以在用户允许的浏览器会话中实际查看界面、直接完成可执行步骤。只有账号登录/扫码、必要授权或用户选择才请求主人操作。深层 QQ 链接经登录跳转到首页并不代表功能消失；页面可能更新，以实际截图/官方界面为准。

1. 打开 [QQ 开放平台首页](https://q.qq.com/#/apps)。如果没有登录，请用户按官网正规扫码登录，不索要普通 QQ 密码。
2. 登录后选择左侧「机器人」（第二项）或首页中间「机器人」卡片的入口箭头，进入「我的机器人」。若没有机器人按官方创建流程建立自己的机器人；若已经有，就选已有那个，核对名称，不另开一个。
3. 进入机器人的管理后台，点击左侧底部「开发设置」。该页通常有「APPID 接入凭证」（上方）、「事件与回调配置」（中部）和「服务器 IP 白名单」（下方）。找到 AppID 和 AppSecret/ClientSecret：原配置字段为 appId 与 clientSecret；按前述一种方式配置，不把截图里的密钥公开。
4. 确认机器人服务范围/私聊消息权限满足主人与该 Bot 的私聊测试。若 QQ 要求配置沙箱测试员或允许用户，按官方页面给予当前主人测试权限；已有许可不要扩大。
5. 点击中部「事件订阅与回调地址」右侧整行箭头，进入「开发设置 / 事件订阅与回调」。查看「接入方式（当前为：WebSocket）」或实际显示。新版 Site 与本地备份都用官方 **WebSocket**。已有 WebSocket 不用修改；若不是，先向主人解释切换和中断风险，再经其确认选择「WebSocket」卡片与保存。**不要选择 Webhook，不需要填写公开 HTTPS 回调地址；不能把 Site 首页、私有 MCP URL 或 OpenAI 的 webhook callback 填到 QQ 回调框。**
6. 同页若有「接收事件配置」，按官方账户界面确认允许私聊 C2C 消息所需事件。仅本人的私聊已验证；全部接收不代表全部获准处理。保持现有正常配置，新增事件须根据用户确需功能和权限确认；两处保存区分别处理，不假定已经保存成功。
7. 「服务器 IP 白名单」关系 QQ API 来源地址，不能根据用户本地 IP、云电脑临时 IP 或一次公共探测乱填，也无需为了新版 Sites 暴露公网端口。如果 QQ 官网确实强制白名单或鉴权失败，核对官方适用 Site 托管出口能力；不得编造 IP、跳过鉴权或随意清空用户已有白名单。无法满足就退回已批准且实际能登录的原路线。

## 三、先建立可信的本人身份（新用户/已有用户）

安装前验证目标机器人和正常授权：

| 步骤 | Dot 自己完成 | 主人配合 |
|---|---|---|
| 下载和审查 | 拉取仓库、检查 README、AGENTS、sites/qq-direct/、src/hold_client.py、tests、实际版本和私有目录；版本缺正式直连源码就先更新到包含该目录的可验证版本，不把合成 probe 冒充正式直连 | 只有私人仓库不可访问才授权或上传 ZIP |
| 新机器人初次配对 | 可先通过 [原本地部署指南](deployment.md) 的 pair.py 官方鉴权、生成一次性配对挑战，确认只绑定正确私聊所有者 | 在自己的 QQ 按 Dot 指示发送一次随机配对消息；确认实际回复 |
| 已绑定 | 核验同一机器人和可信已有 owner 绑定，按获准的安全配置将本人绑定用于私有 Site；不重建绑定、不猜 OpenID | 如需将已验证绑定授权给自己的 Site，在私聊确认 |
| 选择切换时点 | 保留原 SQLite 队列/绑定及恢复备份，先检查待答与发送状态；原本地 listener 停止、其旧自动恢复项暂停、确保不再登录，与 Site 开启时点分离 | 同意短时切换并参与一次测试 |

配对成功表示已验证该机器人的原所有者，不等于 Site 已安全绑定；Site 配置必须限制已验证 owner。不能根据相同 QQ 昵称或群 OpenID 猜身份。对于已配对的生产旧机器人，初次迁移前以真实 QQ message ID 对照已答/未答/不确定记录，两个库 ordinal 不能直接对应。使用 src/migration_ledger.py 与 Site qq_reconcile_export/apply 核对 SHA256(真实 QQ message ID 的 UTF-8 bytes) 与终态/回执 hash，先停旧连接、备份，再按 [Sites 迁移步骤](sites-mcp-events.md) 执行；不能公开 hash 账本或自动改变不确定发信状态。疑似重放消息隔离，不能因消息文字相同就断定重复，也不能见到类似文字就重发。曾观察旧测试 333 疑似重新出现，未经真实 ID/发送状态核验不回应。当前真实连接仍在使用时不得并排开启 Site QQ 网关，以免互踢、漏消息或双回。

## 四、由 Dot 部署自己的固定私有 Site（主路径）

1. **审查源码并测试。** 使用官方仓库 sites/qq-direct/ 固定模板，不用作者实际部署地址；README/构建说明、Worker 的身份授权、官方 HMAC 回调、D1 migration/lease、接收去重/发送预留、固定看护页面和日志安全逐项认真核对。使用该目录的实际 package/test/build 命令在隔离副本离线运行；客户端使用其 tests；读取仓库内当版测试结果以复验当前版本，不只看上一轮“通过”。若本版缺代码就停止选择新版，核实更新来源。合成实验目录 experiments/sites-events-probe/ 只用于官方事件能力排查，不是正式 QQ Worker。
2. **确认官方能力。** 在 Dot 当前账户检查 Sites 的实际 get_capabilities、Cloudflare HTTP + D1、MCP capability、发布和插件权限、事件任务资格。读取 [Sites 官方插件托管](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites)、[MCP Events](https://developers.openai.com/plugins/build/mcp-events) 和 [本项目 Sites 实测指南](sites-mcp-events.md)。不因自己的电脑没有公网 IP、或 Worker 不支持 raw TCP 就直接放弃 Sites；也不保证所有账号都支持。需要原生授权，直接请主人确认具体权限；不绕过限制。
3. **创建自己新的 owner-only Site。** Sites create_site 注册、核对所有者与分享范围，在本地模板的 .openai/hosting.json 写入本次工具真正返回的 project_id，按实际模板保留 capability（mcp）、D1 binding 和其它字段。使用正常官方 Sites source workflow、构建、迁移、保存版本和私有发布工具；D1 migration 通过原生部署生效，不能盲建表或丢库。不得硬编码作者的 Site ID、URL、部署凭证或把 Site 改公开。
4. **私有配置。** 使用当前 sites/qq-direct 模板声明的字段和原生 Sites 环境变量/Secrets 工具配置同一 QQ bot。字段与首次授权身份见 [Sites 配置表](sites-mcp-events.md)：QQ_APP_ID、QQ_BOT_SECRET、QQ_OWNER_OPENID、PROBE_STATE_KEY、RELAY_HMAC_KEY、HOLD_ALLOWED、HOLD_DIRECT_REPLY、QQ_AUTH_TRUSTED、QQ_ENROLL、QQ_EXPECTED_OWNER_PRINCIPAL。初始 mode 必须 paused；QQ_AUTH_TRUSTED=yes 仅在真实平台 owner-only 且实际确认伪造身份 header 被剥离后设置。本次 owner-only 实测为1名所有者，外部与群0，匿名/伪造owner header/仅服务token/服务token加伪造身份 四类 /mcp 请求 全部401；每位用户部署后都要复验并记录，不能因源码有校验就假定平台信任成立。新站首次绑定由 owner-private enrollment + 平台验证的 expected principal 限定，核实成功后改 locked；已有可信绑定也不能猜 OpenID。各密钥用途分开。机器人凭据或已有可信绑定转入其本人 Site 前应得到明确授权；不在源码、前端、日志、聊天、Git 或普通命令行参数打印。用原生密钥工具设置 secret、确认 redacted 配置状态与下一部署已生效。若原生 service access、站点 secrets、可信绑定移入能力缺失，保留本地后备而非假装通过。
5. **连接自己的插件和事件。** 私有发布后核对 get_site 的 owner-only 和实际部署成功、MCP capability 以及关联的原生插件；需要安装/Connect 就按官方流程。确认目标仍是这个账户的原 Dot，插件实际存在 qq_inbox、qq_reply、qq_history、hold_status、qq_mode_status、mode_set、qq_reconcile_export/apply、qq_archive_export 与正式私聊事件 qq.sites.inbox（以本版 schema 实际名称为准）。若 MCP Events 提示未确认访问权限或需要批准，先直接向主人发起本次事件订阅的具体授权请求（见 [MCP Events 授权步骤](dot-install-runbook.md#mcp-events-未确认访问权限先请主人授权别直接放弃)），获准并完成必要原生确认后继续实测；不把待授权默认当成拒绝或账号不支持。普通 tools/list 成功不足以证明 event；使用实际原生事件订阅入口、已授权事件名/参数、真实签名 challenge 和活动订阅，不能自己捏造 callback URL 或 signing secret。若不确定该账号是否具有事件能力，先按合成探针排查并取消探针任务，再正式接QQ。真实事件任务指令见 [automation-prompt](automation-prompt.md)。
6. **固定看护页面与云电脑持有流。** 让 Dot 在自己的云电脑打开本次部署返回的私有 Site 固定看护首页 /，核对仅 owner 能查看，页面只显示实际网关健康/租约/ACK 状态与说明，不显示私聊、QQ 绑定 ID、token、callback URL 或 secret。正式版本禁用旧 /relay、/qq/callback、trial 与旧导入入口。打开页面仅为查看和验收，**不是 keepalive 的充分条件**。从该 Site 实际取得官方服务访问凭据（service access，只对本 Site 有效）和本人的独立 relay HMAC key；写入本次授权私有目录 relay-config.json（目录700、文件600），不可回显，不使用浏览器 session cookie 冒充服务访问。字段示意（所有占位都换为原生实际值）：

       {"site_base":"<本人的默认私有 https Site URL>",
        "site_service_token":"<本 Site 的原生 service token>",
        "relay_key_b64":"<该 Site 独立共享的32字节随机 key 标准 Base64>"}

   使用本次正式版本配套的 src/hold_client.py 走实际 /hold 请求：OAI-Sites-Authorization + 本版受限 HMAC 签名（旧签名与新版不混用）、随机 run_id 与 duration_seconds=720；客户端不断消费响应的 NDJSON 健康流，EOF/25秒无进展按规则退避重连，401/403等拒绝停止，不盲重试。启动不得与未退出的旧 QQ listener 并行。常规命令（目录为本人实际授权路径）：

       python -u src/hold_client.py watch --private-dir "$DOTQQ_PRIVATE_DIR"
       python src/hold_client.py status --private-dir "$DOTQQ_PRIVATE_DIR"

   保证一个实际进程锁+PID。初始 paused 模式只做授权和健康校验，完成跨模式账本核对后，用 qq_mode_status 确认状态，并经实际授权的 mode_set 工具依其 schema 开 direct；不得通过修改秘密或库绕开。status fresh_chunk 最近有效流仍不能单独当 QQ 已连，Site 端还要独立唯一 lease、真实 QQ READY/RESUMED/ACK、connected。不得通过循环多开任务或延长平台允许生命周期强行保活。云电脑暂停、托管更新可能中断，实际 55 恢复仍很重要。
7. **设置用户授权的 55、升级检查。** 真实事件为首选触发，55按主人选择且当前账户实际支持的周期取待答消息与检查流/租约/ACK。先确认可用调度能力，列出真实可选周期，说明越短越频繁、故障恢复可能越快，由主人决定并确认；随后按该周期创建并核验实际任务。不擅自默认最快或五分钟；若无定时能力，则明确说明无法自动健康恢复，保留事件触发/手动检查，不绕过限制，落空后备及正常恢复；详见 [55](operations-55.md)、[automation-prompt](automation-prompt.md)。已到消息先回，勿把状态、备份、素材、版本作为首句固定前置。本项目已有只读 python src/update_check.py；空闲时按用户批准节奏检查，若新版本先隔离审查测试、报告再经批准更新。正式自动化是否安装成功以真实任务状态为准，不能只说“已加进提示词”。[更新检查说明](update-check.md)。

## 五、主人参与一次实际测试，Dot 完整验收

1. 在固定 Site 状态页确认独立 lease、健康有效流、已认证 QQ 机器人握手与 ACK、对应活动订阅；确认旧 listener 真正退出。只在用户明确同意后让其从本人 QQ 发一条约好的新测试消息（新的内容，发送一次），不要主动发无意义消息。
2. Dot 核对真实 QQ message ID、QQ 消息原始 timestamp 转为 qq_sent_at（UTC 毫秒或 null），本地/站点接收 received_at、回复时间分别保留、Site 事件 id、平台对应任务启动、实际 qq_inbox 取得该条、qq_reply 结果、首条 QQ API accepted 时间。主人确认 QQ 客户端确实显示回复。事件 receipt、HTTP200、进程锁、QQ heartbeat、API accepted 分别是不同证据，不得替代实际显示。
3. 实测样本：v6 真实444从Sites入库到QQ API接受20.496秒（旧代码未保存官方发送时间）（任务启动5.066秒/随后至QQ API接受15.430秒）；旧333样本108.865秒（等待105.677、发送3.188）。这只说明已有真实直连成功而且该次明显快些，不是所有时刻的保证。旧333已通过真实消息ID哈希严格核对为旧版已答，并由持久账本阻止重复发送，不因模板文字或相同内容直接重复答复。正式v7随后连续五条本人消息真实接受，原始QQ时间到API接受中位数21.525秒，详见验证记录；大突发、冷/热、长期续租、失效和云重置仍要另外实测；当前账户有每小时最多12次迭代配置，不把一次成功宣传成无限即时触发。
4. 测完核对合成探针暂停/取消订阅。若正式直连工作，保留55后备，实际检查各定时项生效；只有主人批准才继续正常长期运行。当前只验收本人私聊，群聊不擅自启用。QQ 新记录官方原始 timestamp 字段为 qq_sent_at（UTC epoch 毫秒|null），接收 received_at 与回复时间独立，旧记录未保存原始 timestamp 时按 null/未知处理，不从接收时间推测。v7 流记录 tick 与不含正文的 message_metadata(run_id,event_id,received_at,qq_sent_at)，云电脑额外记录观察时间，非第二个QQ连接。空闲时可按实际游标分页 qq_archive_export(cursor,limit<=20) 并把真实 JSON 通过 stdin 交给 src/site_archive.py --private-dir 本人私有目录自动合并，另用 src/history_backup.py snapshot <private> <target> 按本人授权保存私有历史并验证；详见 [Sites 归档](sites-mcp-events.md#私有历史归档原始时间与版本检查非回复热路径)。仅实现工具不等于每只 Dot 已配置长期归档。跨模式恢复、Site D1 + 私有密钥/绑定/任务备份和持久化仍须专门验收，不承诺“永久不清理”“一定免配对”。
5. 若直连未通过、授权缺少、状态异常：先告诉主人具体证据、哪一层失败。经主人确认安全回退时先停止正式事件/55重拉 Site 的分支、结束 hold 客户端并确认原 Site 独立租约/QQ会话释放，然后核对原本地队列和绑定、启动唯一旧本地 listener，确认新的 READY/RESUMED，恢复原55；旧备份保持可用。不得两种模式同时在线、不得猜新绑定或重发结果不明确的消息。详细边界见 [55](operations-55.md)。

## 六、历史探索：不要照搬旧 Webhook

此前探索过公开 QQ Webhook，也做过 Sites 无登录短 WebSocket 试验；那是为了研究可行性，不是当前安装步骤。正式新版继续使用 QQ 后台 WebSocket。若看到旧版本手册要求把 HTTPS 地址填到 QQ 后台、开放 Site、选择 Webhook，**不要照做**。原实验后来建成的接收站做过签名验证和匿名拒绝，但 QQ 后台两次保存失败、没有相应 Worker 请求记录，未划定原因。这解释更换路线的决定，不代表所有腾讯 Webhook 一定不可用。

### 本次真实 QQ 后台验证的结果记录

独立公开试验站实际接受合成地址验证挑战，正确签名返回 200、错误签名拒绝、非本人试验消息丢弃；匿名管理路径返回 401。QQ 官方后台保存回调 URL 时仍提示「回调地址无法访问或返回非法响应」，当前接入方式仍为 WebSocket。后续开启不含正文和密钥的固定分类诊断，公开地址人工请求可以入站、腾讯后台点击保存后没有相应 Worker 接收记录；腾讯、阿里与 Cloudflare 公共 DNS 均能解析该域名。这尚不能确证是腾讯回调出口、网络可达性、域名策略或其他因素。不得把此问题误判成已验签失败，也不要要求用户反复切换。此次停止临时公开接入，恢复站点为私有，停止试验订阅，保留原有 WebSocket 和 55。


## D. 授权不等于让主人自己做

如果 Dot 遇到“不允许使用”、权限缺少、账号没有连接，先区分：

- **用户能够授权的操作：** 告诉主人具体要批准什么、涉及什么范围、为何是当前必要步骤；直接通过相应原生授权/安全登录流程提问，不要只说“不能用”。例如：“为了创建这个只对你可见的 Site，需要你批准此次 Sites 发布。”
- **需要用户亲自操作的步骤：** 用实际界面名称、确保正确的官网链接以及该步的预期结果指导主人。扫码/验证码走安全流程，不能让主人在普通公开聊天中提交密码。
- **平台不允许或账户无资格：** 不能绕过平台安全、生命周期、订阅频次或授权；给出实际缺少的能力并说明可安全继续的 55 方案。
- **用户拒绝或推迟：** 尊重，不继续执行被拒绝的动作。先完成不需要该授权的可逆工作，保留已可用的连接。

每次只在必要时要求一次明确配合，办完继续自动执行；不要反复要求同一种授权，不要让用户自己搭一个服务器、调一大片参数再回来。安装成功必须由真正的输入、实际处理、实际发送或独立事件触发来验证，不能只报告工具“运行了”。
