# DotQQBridge

[English](README.en.md)

**让你的 Dot 也能在 QQ 里陪你聊天吧！(ฅ'ω'ฅ)**

这个小项目把 QQ 官方机器人和 ChatGPT 的 Dot 连了起来。以后不用一直打开 ChatGPT，也可以在 QQ 里找自己的 Dot 聊天、交代事情、收消息，甚至发发可爱的表情包。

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

**只需要一个 ChatGPT Dot 和一个 QQ 官方机器人，其余的部署工作交给 Dot 就好啦。**

先到 [QQ 开放平台](https://q.qq.com/) 创建自己的机器人，获取 AppID 和 AppSecret。

### 方式一：直接交给 Dot（最简单）

1. 把 [项目 ZIP](https://github.com/3031637853/DotQQBridge/archive/refs/heads/main.zip) 发给你的 Dot，或者直接把本仓库链接发给它，让它自行下载。
2. 在与 Dot 的私聊中提供机器人的 AppID 和 AppSecret，明确允许它用于配置。
3. 告诉它：「帮我按项目说明部署 DotQQBridge，并接入 QQ。」

Dot 会负责准备环境、配置、启动监听和设置定时任务。根据它的提示在 QQ 上完成一次配对即可。

### 方式二：先在本地填好配置（不想在聊天里直接发送密钥）

1. [下载项目 ZIP](https://github.com/3031637853/DotQQBridge/archive/refs/heads/main.zip) 并解压。
2. 在项目根目录创建 `.private` 文件夹，把 `config/credentials.example.json` 复制进去，重命名为 `credentials.json`。
3. 在该配置文件中填入自己的 AppID 与 AppSecret：

   ```json
   {
       "appId": "你的 AppID",
       "clientSecret": "你的 AppSecret"
   }
   ```

4. 把配置好的项目重新压缩，**私下发给自己的 Dot**，告诉它按项目说明完成安装和 QQ 配对。

这个方式不必让 Dot 在聊天里读取或回显密钥；桥接程序启动时自行读取配置。两种方式都会把凭据交给 Dot 的运行环境，配置好的 ZIP 不要公开上传。

### 然后呢？

根据 Dot 的提示，在自己的 QQ 私聊中完成配对。成功后，就可以在 QQ 上试着说一句「你好呀」啦！(≧▽≦)

如果想亲自安装，完整命令、环境说明、配对和迁移流程都在 [部署指南](docs/deployment.md)；Dot 的维护规则见 [AGENTS.md](AGENTS.md)，定时任务见 [55 接力提示词](docs/automation-prompt.md)。已有配置或配对可以沿用，不需要重新创建机器人。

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
