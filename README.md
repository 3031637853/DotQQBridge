# DotQQBridge

[English](README.en.md)

**让你的 Dot 也能在 QQ 里陪你聊天吧！(ฅ'ω'ฅ)**

你好呀，我是 31！这个小项目把 QQ 官方机器人和 ChatGPT 的 Dot 连了起来。以后不用一直打开 ChatGPT，也可以在 QQ 里找自己的 Dot 聊天、交代事情、收消息，甚至发发可爱的表情包。

而且，QQ 里的还是原来那只 Dot，不需要再接一个独立的大模型 API。

## 能做什么？

- **私聊**：在 QQ 里和自己的 Dot 对话，由 Dot 回复消息。
- **主动通知**：让 Dot 把主人需要的进展、提醒等消息带到 QQ。
- **个性化聊天**：可以维护称呼、语气和聊天规范，支持颜文字、多条消息分开发送。
- **表情包和媒体**：收集自己的表情包，按内容、情绪分类，聊天时挑选合适的图片；也提供图片和文件发送工具。
- **消息记录**：使用 SQLite 保存接收到的消息、回复与传输状态，重启后可继续处理。
- **可选群聊**：单独管理群聊上下文和权限，默认关闭。

收到消息就先回应，需要查资料或者执行任务时再继续处理；表情包也要看语境挑选，不能随便乱发呢 (｡･ω･｡)

## 它是怎么工作的？

```text
     QQ 用户  <-->  QQ 官方机器人
                         |
                   WebSocket 网关
                         |
                    DotQQBridge
                         |
                   SQLite 消息队列
                         |
                   ChatGPT Dot
```

Bridge 负责收发消息和维护队列，真正理解消息、生成回复、执行任务的是 Dot。

目前采用 **55 接力**：每 5 分钟唤醒 Dot 一次，在可用时段内持续等候消息并处理，下一轮接着来。实际响应速度受平台调度影响；它不是逐条消息即时唤醒的服务。详细原理见 [55 接力方案](docs/operations-55.md)。

## 快速开始

准备一个自己的 [QQ 官方机器人](https://q.qq.com/) 和 ChatGPT Dot。现在实际测试环境是 Linux / Python 3.12；Python 3.10+ 可用，Windows 用户可以使用 WSL 或 Linux。

**1. 安装依赖**

```bash
git clone https://github.com/3031637853/DotQQBridge.git
cd DotQQBridge
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

**2. 填写机器人配置**

```bash
export DOTQQ_PRIVATE_DIR="${DOTQQ_PRIVATE_DIR:-$PWD/.private}"
install -d -m 700 "$DOTQQ_PRIVATE_DIR"
if [ ! -e "$DOTQQ_PRIVATE_DIR/credentials.json" ]; then
    install -m 600 config/credentials.example.json "$DOTQQ_PRIVATE_DIR/credentials.json"
fi
chmod 600 "$DOTQQ_PRIVATE_DIR/credentials.json"
```

创建 QQ 机器人后，把 AppID 和 AppSecret 分别填入 `.private/credentials.json` 的 `appId` 和 `clientSecret`。已经填好就跳过。老用户若使用外部目录（如 `$HOME/.local/share/dotqqbridge`），请在运行上述命令前将 `DOTQQ_PRIVATE_DIR` 指回原目录，沿用原有配对。

也可以把项目交给 Dot，告诉它按 [项目规范](AGENTS.md) 和 [部署说明](docs/deployment.md) 安装。未经你明确允许，助手不得读取凭据文件，桥接程序在登录时会使用它。你主动提供两项明文时，助手可直接写入，不回显。聊天和上传的文件都可能留存密钥，含密钥的压缩包请勿公开。

**3. 配对并启动**

```bash
python src/pair.py
python -u src/bridge.py listen
```

新机器人只需配对一次：按照工具提示在自己的 QQ 私聊中完成确认，配对成功后启动监听器。另开终端（使用相同私有目录）即可查看状态：

```bash
python src/bridge.py status
python src/bridge.py pending
```

**4. 接入 Dot**

参考 [从零部署](docs/deployment.md) 和 [Dot 定时任务配置](docs/automation-prompt.md)，让自己的 Dot 使用 Bridge 的消息队列。

到这里，就可以试着在 QQ 上说一句「你好呀」啦！(≧▽≦)

## 项目结构

```text
DotQQBridge/
├── src/             # 配对、网关、队列、媒体和表情包工具
├── config/          # 示例配置与聊天规则模板
├── docs/            # 部署、架构、使用说明与验证记录
├── tests/           # 离线测试
├── experiments/     # 历史实验（非日常运行入口）
├── AGENTS.md        # 项目维护及 Agent 工作规范
└── README.md
```

## 更多玩法与文档

| 想做什么 | 去这里 |
| --- | --- |
| 安装、配对、迁移自己的 Dot | [部署指南](docs/deployment.md) |
| 自定义聊天语气和偏好 | [聊天规范](docs/conversation-guide.md) |
| 给自己的 Dot 收集表情包 | [表情包素材库](docs/sticker-library.md) |
| 看看消息如何传递 | [架构与数据](docs/architecture.md) |
| 尝试群聊功能 | [群聊接入](docs/group-chat.md) |
| 调试及查看实际测试结果 | [故障排查](docs/troubleshooting.md) · [验证记录](docs/verification.md) |

群聊是实验性扩展。由于 Dot 可能掌握主人的私人信息，群聊存在意外泄露风险，**不推荐把有私人上下文的 Dot 用于群聊**。私聊会更合适。群聊配置及权限说明见上方文档。

项目中的 MCP Events 是历史实验，尚未实现稳定的事件唤醒，无需运行它即可使用正常的 55 私聊方案。

## 一起维护

欢迎查看源码、提出想法和改进。可以先在本地运行不需要 QQ 凭据的离线测试：

```bash
python -m unittest discover -s tests -v
```

详细见 [贡献指南](CONTRIBUTING.md) 与 [安全和隐私](SECURITY.md)。

本项目采用 [MIT 许可证](LICENSE)，私有聊天数据和个人素材不包含在公开仓库中。

希望每只 Dot 都能找到属于自己的小天地。(*´▽`*)
