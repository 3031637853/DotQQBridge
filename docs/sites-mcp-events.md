# 让同一只 Dot 被事件唤醒：Sites 托管 MCP Events

## 正式私有 Sites 直连：v6 真实验收与 v7 加固

> 本手册描述正式 direct，并保留前期合成探针排错。**不需要自备 VPS、公网 IP 或旧 Tunnel。** 给自己的 Dot 执行；具体 QQ 后台与主人配合看 [完整安装指南](dot-install-guide.md)。

截至 2027-01-01，owner-only Sites v6 已实现并实际验证本人 QQ 私聊：云电脑正常持有有限 HTTP streaming 请求，Site 在该请求中建立 QQ WebSocket，事务收件、D1队列、去重、MCP Events；同一 Dot 使用 qq_inbox / qq_reply / qq_history 直接读取和回复。云电脑只持有/消费健康流，不逐条附着、导入、搬运。固定看护页面只在自己的私有 Site 内显示健康状态；浏览器打开页面便于核验，但真正的有限流由配套 src/hold_client.py 消费。Site 和 Dot 云电脑不是同一运行环境。**双重监听已由主人确认：实时 MCP Events 与55定时任务双触发、同一 Site 持久队列和同一原子回复账本。** 两路可以同时发现同一条待答消息，但只能有一个原子发送预留成功；重复路径停止该条回覆及重复工作。按真实QQ message ID去重，不按timestamp、正文或不同库ordinal判定。底层只有一个 QQ WebSocket；Site 故障时原本地监听仅经停止旧网关和精确账本对账后回退。

| 真实测试 | QQ消息至首条 QQ API accepted | 分段 |
|---|---:|---|
| Sites v6（444） | 20.496秒 | 任务启动5.066秒、启动至接受15.430秒 |
| 旧333 | 108.865秒 | 等待105.677秒、发送3.188秒 |

不同样本，非统一延迟或倍率保证；真实模型消费与 QQ API accepted 是证据，客户端显示/已读时间另计。旧333另有疑似重放条目，未经真实 ID/终态核验不重新回复，不能以文字相同判定。当前仅本人私聊验收；连续消息、限频、续租、长时间运行、跨云重置、群聊仍须分别验证。QQ 原始 timestamp 保存为 qq_sent_at（UTC epoch 毫秒或 null）；站点接收时间 received_at、实际首回复接受及云电脑观察时间分别测量，旧历史未保存原时间时保留 null/未知，不由入队时间逆推。v7 流仅包含 type=tick 健康片段与 message_metadata（run_id、event_id、received_at、qq_sent_at）供持有者记录观察时间，不带用户正文。这个对照是同一个 Site 的两个观测点，不是两条 QQ 会话。

## 正式固定模板、身份与秘密

1. 从官方仓库 sites/qq-direct/ 获得固定 Worker、迁移、构建/测试，src/hold_client.py 为配套客户端。每个 Dot 自己审查源代码（身份校验、配对、消息队列/发送预留、签名、lease、看护页面与日志），在隔离目录构建/测试，使用本版测试与实际 schema。不要复用作者运行站点、个人配置、密钥、URL、ID、绑定或部署档案。experiments/sites-events-probe/ 只是合成诊断，不是正式 QQ Worker。
2. 创建自己的 **owner-only** Site，使用原生网站工具确认 Cloudflare HTTP+D1 与 mcp capability，源代码保存、构建、迁移和私有部署按官方流程。固定看护页为 owner-only 首页 /，只显示状态与说明，不展示私聊、帐号、回调信息或密钥；正式版禁用旧 /relay、/qq/callback、trial 与旧导入入口，避免照抄历史试验路线；Dot 在自己的云电脑打开。初始 mode=paused。真实核查站点访问保护及伪造身份 header 被剥离后，才设置 QQ_AUTH_TRUSTED=yes。新站仅通过 owner-private enrollment 加平台已验证的 expected principal 进行首次配对，成功锁为 locked；已有可信 owner 绑定核对后沿用。
3. 使用实际模板字段和官方原生 environment/secret 配置；先获得主人明确授权 Site 使用同一机器人凭据与可信绑定。账号及密钥不回显或写公开 Git、前端、日志、普通命令参数。检查 redacted 配置、原生版本修订和实际部署。

| 字段 | 安全用途 |
|---|---|
| QQ_APP_ID、QQ_BOT_SECRET | 自己的 Bot AppID、AppSecret；机器人秘密用 native secret |
| QQ_OWNER_OPENID | 同一 Bot 可信、验证过的私聊 owner；私有，不猜或公开 |
| QQ_EXPECTED_OWNER_PRINCIPAL | 平台真实确认的本站 owner principal，绝非自报 header 或 QQ 昵称 |
| QQ_ENROLL | 新站首次配对 owner-private；核验成功马上 locked；原可信绑定保持 locked |
| QQ_AUTH_TRUSTED | yes 仅在确认原生 owner-only 且伪造身份头被剥离后设置 |
| PROBE_STATE_KEY | 本站独立随机32B标准Base64加密 key，native secret |
| RELAY_HMAC_KEY | 本站独立随机32B标准Base64持有流共享 key，native secret，与本地 relay_key_b64 对应 |
| HOLD_ALLOWED、HOLD_DIRECT_REPLY | 只有获准使用该正式功能才设 yes；仍须从 paused 安全迁移至 direct，不靠配置绕开锁 |

4. 连接自己 Site 的原生 MCP 插件，核对 qq_inbox、qq_reply、qq_history、hold_status、qq_mode_status、mode_set、qq_reconcile_export/apply 都确实可用（参数以本版发现的 schema 为准），正式事件 qq.sites.inbox。原生平台完成正常签名挑战与活动订阅，任务指令见 [automation-prompt](automation-prompt.md)；不要自己伪造 callback、whsec、event id。 若出现 MCP Events 未确认访问权限，按 [安装任务单](dot-install-runbook.md#mcp-events-未确认访问权限先请主人授权别直接放弃) 主动向本人请求当前事件订阅授权，完成必要原生审批后再发现 schema、核验订阅并实测；缺少用户确认不能作为默认放弃的理由。默认模式 paused，先核对账本后通过实际授权的 mode_set 到 direct。
5. 在自己云电脑获准的私有目录 relay-config.json 配置 site_base、站点原生 service token、relay_key_b64，固定看护页面同时打开供本人核验；使用正式配套客户端，因为旧 /hold 签名已升级，不能混用旧客户端或为此放松校验。客户端持有720秒有限请求、消费 NDJSON，约25秒无有效进展/断流正常退避；配置拒绝先修正。真正控制连接的是流和 Site 的独立唯一 lease，不是网页加载或缓存 ready。

       python -u src/hold_client.py watch --private-dir "$DOTQQ_PRIVATE_DIR"
       python src/hold_client.py status --private-dir "$DOTQQ_PRIVATE_DIR"

   按当前账户实际支持且主人选择的周期由 [55](operations-55.md) 核验真实锁/PID/近期有效流，以及 Site 独立 lease、QQ 握手/ACK/connected；有真实待答先回，再检查。云电脑暂停、平台回收仍可能中断。不能把普通事件合成回调状态等同于 QQ 已连，不能绕过平台频率或生命周期（本次实际任务配置最大12次/小时，别的账户实查）。

## 正式迁移：先停旧网关，再核对真实 ID

同一个机器人不能并行打开旧本地 WebSocket 与 Site QQ 网关。已有旧运行先暂停相应恢复项、正常停止旧 listener、确认真实锁释放；留可信绑定及一致私有备份。以本地 src/migration_ledger.py 导出 SHA256(真实 QQ message ID 的 UTF8 bytes)、状态与回执 hash，仅保存授权私有位置，不含正文或实际 ID，目的文件不能已存在：

    python src/migration_ledger.py export --private-dir "$DOTQQ_PRIVATE_DIR" --file /实际授权私有路径/legacy-ledger.json

保持 Site mode paused，通过实际 qq_reconcile_apply / qq_reconcile_export 核对双方账本、冲突与终态，禁止靠消息文字、ordinal 或推测替代真实 ID。疑似重放/不明结果隔离，accepted 不退级；reserved、uncertain、rejected 不能自动重发。实际工具参数按当前 schema，不能手工猜字段。核验同一机器人、绑定和唯一租约后经授权 mode_set direct，qq_mode_status 验证。回退先 mode_set paused、暂停正式事件/恢复项、结束 hold、确认 Site lease 释放，导出 Site 真实账本，使用本地 apply 离线核对（旧 listener 停止）：

    python src/migration_ledger.py apply --private-dir "$DOTQQ_PRIVATE_DIR" --file /实际授权私有路径/site-ledger.json

账本不是完整历史迁移，hash 仍是私有身份关联资料，不得公开。D1 持久记录与全部跨重置恢复不同；Site、任务、绑定、加密 key、服务访问、持有客户端各自确认，不重新建机器人的空白配置覆盖可信记录。用户发新测试消息时真实核对 QQ ID、原始 timestamp（未知就未知）、接收、平台事件、任务启动、工具读取及 API accepted，用户确认客户端真正显示。不将合成或回执测试当实际回复。

## 私有历史、归档、原始时间与版本检查（非回复热路径）

- 当前归档接口 qq_archive_export(cursor, limit<=20) 分页提供该 owner 的私有历史。首条回复完成、空闲时按实际游标逐页读取，程序自行通过 **stdin JSON** 交给本地 src/site_archive.py 合并；不手工让模型逐条整理，不公开日志中显示正文或标识。只有主人允许的私有目录才可保存。v7 使用 qq_sent_at 毫秒或 null；received_at/回复接受时间分别保存，历史缺原始 timestamp 不填假值。
- 使用当前返回的真实 JSON，交给配套本地脚本：

      python src/site_archive.py --private-dir "$DOTQQ_PRIVATE_DIR"    # JSON 从 stdin 输入，不在聊天/普通 shell 参数中粘正文
      python src/history_backup.py snapshot "$DOTQQ_PRIVATE_DIR" /实际授权私有目标
      python src/history_backup.py verify "$DOTQQ_PRIVATE_DIR" /实际授权私有目标

  history_backup snapshot 支持旧历史库及新 tombstone。核对 snapshot/verify 的实际输出，不把 demo 测试或一次 snapshot 当永远持久；不含私有 Site URL/credentials，真实历史仍是私有数据，只在已授权持久存储保留。D1 归档与本地备份工具存在，不等于每只 Dot 已经配置定时归档或完整云重置成功。
- 已验证只读版本检查 python src/update_check.py（本次 HEAD 2093653...，公开 main 为 up_to_date，dirty=true，无覆盖）；新的 checkout/远端/部署版本仍要实际核对。依 [版本更新](update-check.md) 安全检查、先离线测试后获准更新，不令更新阻塞首条回复。
- 最终公开模板候选的 Python 仓库24项测试、正式 Sites 模板23项测试通过（安全开发工作区另有32项含历史试验回归）；这与正式真实 QQ、边界四请求401等现场证据分开记录，不据此宣称所有账户、流长期续航或群聊都已验收。

## 1. 前期独立合成事件试验（历史与诊断证据）

旧 Secure MCP Tunnel 工具曾正常使用，签名回调403，验证未完成；实验已停止。Site 合成验证依次实际通过 discovery/events/list、修正 MCP2.0 metadata 后 subscribe/challenge、D1 活动订阅；按钮点击到平台收到0.214秒，任务启动6.537秒，匹配 probe_observed 17.029秒。第二个连续事件只见200、无独立观察，随后 pause+unsubscribe。这不是 QQ 消息延迟，HTTP200 还是不等于模型启动。下面是合成 probe 的独立排错流程，正式安装已能用固定直连模板，遇到资格疑难才复测。
## 2. 先正确理解权限与工具

给用户现场安装时，配合 [Dot 与主人配合安装指南](dot-install-guide.md) 使用。

1. 阅读 [项目工作规范](../AGENTS.md)、[55 接力](operations-55.md)、[云电脑恢复](cloud-recovery.md) 和本手册。核验已有 QQ listener、绑定和 55 后备仍健康；不用重复配对，不要为测试关掉真实监听。
2. 打开当前可用的 Sites 技能并获取 get_capabilities。本次账户返回 Cloudflare Worker HTTP、D1；别因为上次工具少或云电脑没有公网 IP 就武断说不支持。不同账号、工作区权限、平台能力不一定相同，必须实查。若当前无正常 Sites、MCP/plugin Events 授权，说明具体卡在哪，不要擅自替用户改账号权限。
3. 按 [OpenAI MCP Events](https://developers.openai.com/plugins/build/mcp-events)、[用 Sites 托管插件](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites)、[创建和使用 Sites](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) 的现行官方流程，分别核验 Sites 发布、插件创建/安装/连接、云端事件任务资格。需用户操作就及时说明；不得用公网开放、旧 Tunnel 或第三方账号中转绕开限制。
### 遇到授权提示或“不允许使用”时

负责安装的 Dot 不要立刻拒绝，也不要把工具未授权、账户资格限制与网络故障混在一起。先查当前 Sites、插件、事件订阅、站点分享和运行时 Secret 的实际能力；若缺少**用户可以授予的**权限，直接在与用户的私聊说明缺哪一项、做什么、涉及哪些数据和范围，发出本次具体授权请求，等用户批准再继续。例如：

- 私有 Sites 发布、安装/连接自己的 MCP 插件，以及创建短期事件测试任务：使用官方流程请求用户的适用授权。
- 正式新版真实 QQ 接入使用此私有 Site 的 QQ WebSocket + 正常有限 hold 流，不公开 Site 或 MCP；任何未来新公开入口须另行授权及验收。
- 现有机器人 AppID/AppSecret 写入独立站点的 Secret 前，明确询问是否允许该用途。密钥不加到源码、README、前端、日志或公开页面，聊天材料不进入测试包。
- 用户批准后，在允许的工具能力范围内接着部署；对平台明确禁止、账号尚无资格或无法授权的能力，如实说明并保留 55，不绕过频率、认证或网络限制。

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

## 7. 不复用旧公开 QQ Webhook

独立公开 receiver 试验时 QQ 后台两次保存回调失败，对应 Worker 没有请求记录；原因未证实，不强行继续。这不是 v6 依赖，不改公开私有 Site、不给 QQ 后台填私有 MCP 地址。已实际在 Sites 两次短连接收到 HTTP101/HELLO，其后在正式有限 hold 请求下完成本人 QQ 收件、事件唤醒和实际 API accepted。短连/单条成功未证明全天稳定；当前通过有限流、独立 lease 与55后备正常恢复。未来若另做公开 ingress，需独立严格官方签名验证、幂等耐重放、本人过滤、durable queue 和 owner-only MCP 的隔离，并请求独立授权；不把试验 public receiver 当正式生产。

## 8. 结束与回退

完成测试或存在明确阻塞就暂停/停止目标 Dot **本次合成事件任务**，走原生取消订阅，观察 events/unsubscribe 真正到达、D1 state=stopped 且已清理加密材料。Site 本地按「停止本探针订阅」也要拒绝后续 ping；已经进行的请求不可撤回。只保存匿名合成状态/时间；没有需要发送到 QQ 的内容。

真正 QQ 继续沿用 [55 接力](operations-55.md)。核验唯一 listener_running、真实 READY/RESUMED、possible_gap，再正常取 pending。不要重启健康 listener、不重复配对、不自动重发历史。要删除本次 Site/插件/数据另循原生删除流程和授权，不擅自删用户服务。禁止把个人 Site ID、私有 URL、真实 callback 信息、任务编号、真正日志、配置密钥放入公开仓库或共享交付包。


### 正式 v7 连续验收
真实私聊五条均被 QQ API 接受，官方原始 timestamp 至接受分别 22.776、20.198、21.525、27.224、18.317 秒；同一 Site event 至云电脑 observation 0.243–0.251 秒。主人确认体验改善。详细阶段数据见 [验证记录](verification.md)。这不是独立的双QQ连接或一般性秒回保证。
