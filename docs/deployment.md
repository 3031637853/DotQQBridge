# 从零部署

适用于独立的 QQ 官方机器人、个人私聊和具有命令执行能力的 ChatGPT Dot。这不是 QQ 客户端外挂，也不需要第三方大模型 API。请勿将个人 QQ 账号密码用于本项目。

## 1. 创建自己的机器人

从 [QQ 开放平台](https://q.qq.com/) 创建机器人，完成平台要求的账号、应用及私聊权限配置。在开发设置取应用 AppID 和 AppSecret。具体菜单与可用能力受平台和账号权限影响；本项目使用官方 C2C 网关与消息接口，不对所有账号的开放资格作保证。

在 Linux（或已配置 Python 的 WSL 环境）建立专用私有目录。开发验证采用 Linux + Python 3.12 + websockets 16；建议 3.10–3.14 中选取依赖兼容的版本，原生 Windows 未适配 fcntl。

    python -m venv .venv
    source .venv/bin/activate
    python -m pip install -r requirements.txt
    export DOTQQ_PRIVATE_DIR="${DOTQQ_PRIVATE_DIR:-$PWD/.private}"
    install -d -m 700 "$DOTQQ_PRIVATE_DIR"
    if [ ! -e "$DOTQQ_PRIVATE_DIR/credentials.json" ]; then
        install -m 600 config/credentials.example.json "$DOTQQ_PRIVATE_DIR/credentials.json"
    fi
    chmod 600 "$DOTQQ_PRIVATE_DIR/credentials.json"

如使用已有外部目录（例如 `$HOME/.local/share/dotqqbridge`），先将 `DOTQQ_PRIVATE_DIR` 设为该目录，再执行上面的命令。所有终端和自动化进程都要使用同一目录。

可以在本地先把 `config/credentials.example.json` 复制到项目根目录下的 `.private/credentials.json`，用可信编辑器填写两项。若已配置，直接保留原文件。

    {"appId":"<自己的 AppID>","clientSecret":"<自己的 AppSecret>"}

委托 Dot 安装时，给它仓库地址或项目压缩包，请它遵守 [项目规范](../AGENTS.md)。如已在本地填写，新建的安装包须包含 `.private/credentials.json`，不要捎带数据库、绑定记录等运行数据。助手默认不得查看凭据文件，桥接程序会在配对和登录时自行读取。若你主动提供两项明文用于配置，助手可直接写入，无需回读。

这是助手的行为约定。上传配置和直接发消息都会把密钥交给接收环境。不要公开含密钥的压缩包，也不要把凭据写入版本库、命令参数、截图或日志。

## 2. 一次性配对

    python src/pair.py

等待 READY 和一次性随机码。核对自己添加的是同一个机器人，在本人私聊中发送随机码。随机码只用于这次配对，勿分享。成功时终端显示 reply_accepted，QQ 收到确认。检查终端与本人私聊均正确，再启动监听。若配对结果不确定，停止并核查，不能直接删绑定重新配对。配对脚本拒绝覆盖已有绑定。

## 3. 运行及验证

一个终端运行唯一监听器：

    python -u src/bridge.py listen

另一个同环境终端：

    python src/bridge.py status
    python src/bridge.py pending

状态 ready 且 listener_running=true 表示当前进程记录的网关握手/锁正常，不代表 QQ 客户端已读。本人发送一条无敏感内容的测试消息，pending 应返回真实 ordinal。用该 ordinal（下例为示意，不要照抄）回复：

    printf '%s' '收到，连接正常。' | python src/bridge.py reply 1

确认 accepted 及本人客户端实际收到。失败参见 troubleshooting.md。普通模块不会创建或调用额外的模型 API。

## 4. 接入 Dot

在能够访问同一 Linux 环境与私有目录的 Dot 中创建当前账户实际支持且主人选定周期的正常任务（先核验可用周期、说明取舍，再由主人选择；已确认的合法周期直接沿用），按 [55 接力提示词](automation-prompt.md) 配置。保持根任务使用正常受支持的命令会话；不要为常驻而绕过服务运行限制。当前实现由 Dot 轮询持久化队列，不是由 QQ 事件直接唤醒 Dot。事件实验默认关闭，不属于部署步骤。

## 5. 停止、备份和迁移

先停用 Dot 自动化，再正常退出 listener 命令会话，确认 listener_running=false。不要删除历史。使用 SQLite 的 backup API/CLI 对 inbox.sqlite3 做一致性备份，并将凭据、绑定、规则、素材分别保存在受控位置。停止监听后再迁移整套运行期状态，启动新 listener 并检查 RESUMED 或 READY、possible_gap 与未处理消息。禁止两个监听器并跑同一队列，也不要把备份上传至 GitHub。

### 云电脑工作目录丢失时

详细的绑定备份与免重新配对命令见 [恢复指南](cloud-recovery.md)。
普通进程重启通常不需要重新配对，但云电脑工作目录丢失与进程重启不同。应当：
1. 从 Git 恢复源码，并使用原机器人配置完成鉴权；不要覆盖仍存在的有效配置。
2. 检查受控私有备份是否属于同一机器人，是否记录了已验证的所有者绑定；无法核验时重新配对。群聊绑定与规则独立核验。
3. 恢复有授权的队列、规则和素材，检查备份的一致性。没有备份的历史或表情包不得宣称已经恢复，也不要自动补发旧消息。
4. 确认旧进程停止、启动唯一监听器、检查网关和私聊实际收发。

首次配对成功及规则、素材更新后，建议及时保存最小必要恢复数据；若所有者需要保留消息历史，则另做 SQLite 一致性备份。个人 Library 或其他所有者授权的私有存储可用于非公开备份，机器人密钥单独安全保管。
