# 55 接力方案（Sites 直连 + 本地后备）

## 新版默认：事件触发，55 照看连接与漏答

owner-only Sites v6 已实际验证本人私聊，v7 在此基础上完成加固及真实恢复连接。**用户确认的“双重监听”指实时事件任务 + 55最短可用周期后备同时查同一 Site 持久队列，不是让本地与 Site 各开一条 QQ WebSocket。** 两条任务即使同时看到同一条消息，程序也按真实 QQ message ID 的原子回复账本争抢：仅一个发送预留可以成功；另一路若看到已处理、预留、重复或未知结果立即停止该条，不再次回复、不重复执行用户任务。禁止以 timestamp 或相同正文去重。QQ WebSocket 由私有 Site 在正常、有效的有限 HTTP streaming 请求中建立，Site 负责收件去重、持久队列、MCP Events，目标 Dot 直接读取 qq_inbox、以 qq_reply 回复、按需 qq_history。云电脑仅运行持有流客户端，消费健康 NDJSON，不逐条取 QQ 正文、手工导入或为每条消息再附着电脑。已到真实待答消息先回复，健康检查、历史备份、版本检查和其他监控放在之后。

### 正常启动与固定看护页面

先依 [Dot 安装指南](dot-install-guide.md) 在自己的 Dot 云电脑审查仓库 sites/qq-direct/ 的源码、构建/测试，注册并私有发布自己的 Site。固定看护页面只允许 owner 查看状态，不展示私聊、原始事件、QQ 绑定 ID、callback 和 secrets。Dot 在自己的云电脑打开该私有页面查看；浏览器仅打开页面并不构成真实持有连接。必须由真正消费 /hold 流的 src/hold_client.py 正常会话持有，每次请求最多720秒。使用自己的独立 relay-config.json（私有目录700、文件600）且先获准设置服务授权、relay key。具体路径换成该账户的真实已授权路径：

    python -u src/hold_client.py watch --private-dir "$DOTQQ_PRIVATE_DIR"
    python src/hold_client.py status --private-dir "$DOTQQ_PRIVATE_DIR"

每个 Dot 仅一个持有客户端；Site 端还要独立的租约互斥，不能把本机进程锁当跨实例网关锁。不要另启本地 bridge.py listen。

### 在当前账户允许的最短合规周期内正常检查（5分钟只是已实测示例）

1. 若已经有待答消息或事件先到达，直接读 **qq_inbox**，立即回复；需要查资料就先发有内容的短确认，再继续处理。消息到达不等待下一轮检查。站点负责发送预留、API 结果、去重和归档，不让模型手工搬运消息。
2. 用 hold_client.py status 看真实进程锁、经过核验的 PID、fresh_chunk（30秒内有效流片段）、状态和 ACK age。核对 Site 固定页面/实际 hold_status 显示的独立 lease、QQ READY/RESUMED 或当前握手、connected 及最近有效 QQ 心跳 ACK。旧 ready 文本、HTTP200、进程存在、近期流片段各自只说明各自的一层，组合起来才有当前活性证据。
3. 若真实进程已退出且不是 operator_required，按正常独立命令会话启动唯一 hold 客户端；已在运行但临时断线，允许它按合理退避重连，等新租约及 QQ 握手和 ACK。不能重复启动持有者、强制重启健康连接或把站点 lease 长期写成常量。配置/鉴权被拒绝，修正后由操作者确认再 watch --after-config-fix，不在每轮检查时盲试。若平台回收或电脑暂停，有限流会断，下一轮恢复取决于任务实际唤醒；不绕过平台限制。
4. 实际检查 qq_inbox 中未收到事件的待答消息：55 本身也是后备。已经回复/发送不确定/未核实的重放不得自动重发。恢复后的 RESUME 可能补收，按真实 QQ message ID 去重；新记录 qq_sent_at（原始QQ时间UTC毫秒/null）、received_at 与真实回复接受时间分别保存。v7 流 message_metadata 和本地观察时间仅对照同一事件，不形成另一条 QQ 连接；旧记录原时间未知不补猜。若发现缺口或状态不明确先隔离、核验、如实报告。
5. 空队列不发无意义通知；其他到期检查可合并同一轮。私有归档只在答复后/空档分页 qq_archive_export（每页<=20）并通过 stdin 交 site_archive.py 自动合并，必要时 history_backup snapshot 并 verify；不逐条搬运，也不声明已配置定时备份。版本检查在空档、按已批准节奏调用 [update_check](update-check.md)，不阻塞第一条回复，不因发现有新提交就更新运行实例。
6. 主人要求停止时，先暂停该事件任务和 55 自动恢复项，再用 stop 正常停止持有客户端，确认状态 running=false、Site lease 已释放/不再持有网关，保留历史。若仅测试完毕，回退到用户批准的原运行模式。

## 旧版后备：本地唯一 WebSocket listener + SQLite

仅适用于 Site 不可用或主人批准切回。两种模式同一机器人**绝不能并行登录**。先保证旧（或 Site）已退出且不会被 55 自动拉起，保存授权数据，核验同一机器人/绑定及两库真实 QQ message ID、已答/预留/不确定状态。通过 [正式迁移](sites-mcp-events.md#正式迁移先停旧网关再核对真实-id) 的 migration_ledger 与私有 Site 账本接口以 SHA256 of exact QQ message ID、状态及回执 hash 核对，Site 初始 paused，核验后 direct。两种数据库 ordinal 不相同；不能盲导入或仅凭内容相同自动去重。测试中出现疑似 333 重放，状态未知的旧条目隔离、不要再次回复；只有具体消息 ID、来源、发送记录验证后才决定处理。正常等待新输入。

原模式使用已实现的统一收件接口：

    python src/bridge.py receive --seconds 20
    # 有真实待答消息时，直接提供自然回复内容（JSON数组）：
    python src/bridge.py reply-parts <真实消息ordinal>

receive 有待答消息时立即返回，无需另调 status/pending；没有消息时检查真实 listener 锁并短等（最多120秒可配、内置有限轮询）。reply-parts 自行事务预留、发送、保存结果和去重，不手工出入队。有复杂请求先短确认。每一合规检查周期的空闲/首次回复后核验：

    python src/bridge.py status
    # 仅当 listener_running=false 且已确认 Site 网关退出：
    python -u src/bridge.py listen
    # 等实际 READY / RESUMED，确认唯一 listener 再收件。

失效说明：云电脑可能在相邻检查之间暂停，队列缓存 gateway.status=ready 仍可能存在。因此看真实锁、握手、possible_gap；RESUME 不保证离线消息全找回，缺口如实报告。原半小时活跃试验，7条入队至接受中位17.62秒，最大39.94秒；不是独立冷启动。

## 实测与边界
真实 Sites v6 444测试，Sites 实际入库至QQ API accepted为20.496秒（旧记录没有QQ原始发送时间）（任务启动5.066秒、启动至接受15.430秒）。旧333独立样本108.865秒（等待105.677秒、发送3.188秒），不同样本、不作统一倍率或保证。该路径不是只有 webhook HTTP200 或假 ACK，实际同一 Dot 收取消息并提交 QQ 文字；用户 QQ 客户端显示时间另计。一次成功不能证明长期并发、订阅续租、重置与所有账户可用；限制/故障先按项目说明处理，保留授权的 55，不绕过频率。当前只验收本人私聊；群聊须单独授权、另行验证。


## 55 并不强制五分钟：每位 Dot 独立选择实际支持的周期

“55”是最初每5分钟检查方案的名称。维护者自己的 Dot 已实测允许该周期；其他账户可能因为套餐、工作空间、客户端、功能开放或具体任务类型而不同，不能仅据套餐名称推定一个固定间隔。ChatGPT 普通定时任务与 Dot 的实际能力也不一定相同，参考 [官方任务说明](https://help.openai.com/zh-hans-cn/articles/10291617-scheduled-tasks-in-chatgpt)，以安装者自己的账户工具 / UI 返回的允许值为准。

安装时由 Dot 自己执行：
1. 检查当前账户实际可用的事件触发、重复任务和允许周期。用户批准后选择最快支持的单个健康任务：允许5分钟则用5分钟，否则按实际允许选项选择最短合规间隔（比如10、15、30、60分钟仅是示例，不代表一定可选）。核验任务确实创建、启用且下一运行时间正确。
2. 如果限制只能小时/每天等更长周期，也可安装实时 MCP Events（若实际支持），该定时任务仍作为漏触发、连接断开后的后备；正常实时回复不等待这个周期。告知用户故障后自动恢复最坏可能等待更久，不能承诺全天在线。
3. 如果重复任务完全不可用，优先保留已实测的实时事件与正常持有流；由主人在 Dot 中手动要求健康检查/恢复，或在已有获准的日常任务中顺带检查。没有真实检查触发时不能承诺自动恢复；只有能实际接到消息并回复的功能才算通过。
4. 不创建多个错峰任务、重复订阅或非授权持续空转来规避平台频率/生命周期。若用户后续获得更短合法周期，可以经其同意改用，不重建重复任务。
