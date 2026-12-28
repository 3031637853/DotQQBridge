# 31 · QQ Bridge
[English](README.en.md)

> **不推荐在群聊中使用 Dot。** Dot 可能持有所有者的聊天历史、文件与其他私人信息；即使设置了独立规则，群聊中仍容易发生意外信息泄露。推荐优先使用本人私聊。


将自己的 QQ 官方机器人连接到同一只 Dot。当前路线是 **55 接力**，不另调模型 API。

- 实测：本人 C2C 配对、文字收发、主动通知、多气泡、持久化队列、RESUMED。
- 55 = 每 5 分钟正常唤醒一次，在该轮持续等待消息直到下一轮；有消息才回复。长期启用，主人要求更改才改。平台不保证严格准点或24小时无缝。
- 历史由 SQLite 保存，已入库数据跨进程恢复；不能查询所有从未投递的 QQ 历史。
- 规范：AGENTS.md、config/chat-policy.json、config/policy-history.jsonl 持续维护，详见 docs/conversation-guide.md。
- 图片/文件小规模发送工具见 src/media.py，真实资格与测试记录见 docs/verification.md。
- experiments/mcp_events 是已停止的 MCP 实验。QQ、官方 Tunnel 和私有插件调用已通过，事件回调 403，未建立自动唤醒。**不要启动该实验。**

## 文件夹结构

    DotQQBridge/
    ├── README.md
    ├── AGENTS.md                     # 代理工作规范与维护入口
    ├── requirements.txt
    ├── .gitignore
    ├── config/
    │   ├── credentials.example.json   # 空字段示例
    │   ├── chat-policy.json           # 通用规则模板，私有配置独立
    │   └── policy-history.jsonl       # 空历史模板
    ├── src/
    │   ├── pair.py                    # 主人一次性私聊配对
    │   ├── bridge.py                  # 网关、队列、收发 CLI
    │   ├── chat_policy.py             # 规则校验/版本化维护
    │   ├── media.py                   # 小图片/文件发送
    │   ├── attachments.py             # 收图和私有下载
    │   ├── stickers.py                # 表情分类及检索
    │   └── group_bridge.py            # 可选群队列与独立规则
    ├── tests/
    │   ├── test_pair.py
    │   ├── test_bridge.py
    │   ├── test_policy.py
    │   ├── test_media.py
    │   ├── test_attachments.py
    │   ├── test_stickers.py
    │   └── test_groups.py
    ├── docs/
    │   ├── architecture.md
    │   ├── conversation-guide.md
    │   ├── operations-55.md
    │   ├── mcp-events-experiment.md
    │   ├── verification.md
    │   ├── changelog.md
    │   ├── sticker-library.md
    │   ├── automation-prompt.md
    │   ├── group-chat.md
    │   ├── deployment.md
    │   └── troubleshooting.md
    └── experiments/
        └── mcp_events/                # 无凭据离线实验，默认不启动
    
    # 运行期私有目录，独立于交接ZIP
    .private/
    ├── credentials.json             # 官方机器人凭据
    ├── binding.json                 # 已验证本人私聊绑定
    ├── inbox.sqlite3 (+ -wal/-shm)  # 收件/发件/网关/事务状态
    ├── listener.lock                # 单监听器进程锁
    ├── chat-policy.json             # 实际私有规则
    ├── policy-history.jsonl         # 私有修订历史
    ├── attachments/                 # 待分类的用户图片
    ├── stickers/                    # 分类后、可检索的表情素材
    └── sticker-seeds/               # 用户自备表情素材

## 部署

支持 Linux、Python 3.10+（实际3.12）、SQLite 和 websockets 16；Linux fcntl 锁，Windows 原生未经适配和测试，可用 WSL/Linux。

    python -m venv .venv
    source .venv/bin/activate
    pip install -r requirements.txt
    python -m unittest discover -s tests -v

操作者自行安全写入 .private/credentials.json（真实 appId/clientSecret；目录700、文件600）；可用 DOTQQ_PRIVATE_DIR 指定外部私有目录，不纳入 Git 或交接包。不要为当前已配对的 Bot 再运行 pair.py。

    python src/pair.py          # 仅新的 Bot，生成随机配对码
    python src/bridge.py listen # 唯一正常监听进程
    python src/bridge.py status
    python src/bridge.py pending
    python src/bridge.py history --limit 20
    python src/bridge.py wait --seconds 20
    
    # 根据 pending 的真实 ordinal 选择待处理项
    printf '%s' '主人，收到啦。' | python src/bridge.py reply 1
    printf '%s' '["收到啦，主人！","我正在看呢。"]' | python src/bridge.py reply-parts 2 3
    # 主人明确授权的本人通知
    printf '%s' '["这是你刚才要的更新。"]' | python src/bridge.py notify-parts

不重发接受或不确定的消息。不要把用户原文拼接成 shell 代码；生成 JSON 时做安全编码。

本项目真实迁移验证：停旧监听、SQLite backup、沿用原授权绑定和数据库；新 listener 成功 RESUMED，后续真实消息收发通过。新部署请按 docs/automation-prompt.md 将 55 方案设为 Dot 的定时任务，不能依赖独立脚本自行创建 Dot 自动化。

本项目采用 MIT 许可证；源码包含原创实现、公开协议参考和测试，不包含实际聊天记录、账户信息、用户素材或第三方运行时。第三方依赖仍适用其自身许可。

## 进一步阅读

- [从零部署](docs/deployment.md)：应用配置、凭据隔离、配对、监听、接入 Dot 与迁移。
- [故障排查](docs/troubleshooting.md)：真实状态、失败回执、图片与平台调度边界。
- [安全与隐私](SECURITY.md)、[贡献指南](CONTRIBUTING.md)。
- [架构与数据](docs/architecture.md)、[开放源代码前的测试记录](docs/verification.md)。
- [55 接力](docs/operations-55.md)、[聊天规范](docs/conversation-guide.md)、[表情包素材库](docs/sticker-library.md)。
- 离线测试可在本地运行，不使用账号凭据、不调用真实 QQ 服务。

许可证：MIT。正式发布前仍需确认仓库归属及公开属性。

## 可选群聊模块
[群聊接入说明](docs/group-chat.md)介绍按群区分消息和所有者身份、群聊/私聊分开，以及指令权限和隐私权限独立规则及二次确认。当前只是离线验证的可选群聊扩展，默认关闭，不影响原55私聊。
