# 云电脑重置后，如何免重新配对？

这里是给负责部署和维护 DotQQBridge 的 Dot 的操作手册。**正常重启不需要配对；即使云电脑工作目录丢失，只要有可信的私聊绑定备份和原机器人的有效凭据，也可以继续使用原来的绑定。**

绑定记录不是大模型记忆。它是 QQ 官方会话里实际验证过的所有者 OpenID 和配对成功状态；需要作为文件单独持久化。下面的备份存到使用者自己的 Library（或使用者授权的其他私有长期存储），不能存在同一个可能被清空的工作目录里就算完成。

## 1. 配对成功后立即备份

在项目根目录执行。若原部署使用独立私有目录，请将环境变量设置为该目录，不要另建空配置。

```bash
export DOTQQ_PRIVATE_DIR="${DOTQQ_PRIVATE_DIR:-$PWD/.private}"
export BACKUP_FILE="$DOTQQ_PRIVATE_DIR/QQBridge-私聊绑定备份.json"
python - <<'PY'
import hashlib, json, os
from pathlib import Path

private = Path(os.environ["DOTQQ_PRIVATE_DIR"])
binding = json.loads((private / "binding.json").read_text())
cfg = json.loads((private / "credentials.json").read_text())
owner = binding.get("ownerOpenId")
if binding.get("status") != "reply_accepted" or not isinstance(owner, str) or not owner:
    raise SystemExit("配对未验证，不能生成恢复备份")
app_id = cfg.get("appId")
if not isinstance(app_id, str) or not app_id:
    raise SystemExit("机器人配置无效")
data = {
    "format": "DotQQBridge binding backup v1",
    "app_id_sha256": hashlib.sha256(app_id.encode()).hexdigest(),
    "binding": {"status": "reply_accepted", "ownerOpenId": owner, "at": binding.get("at")}
}
fd = os.open(os.environ["BACKUP_FILE"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
print("配对备份已生成，不含密钥或消息正文")
PY
```

然后由 Dot 调用自己的文件保存能力，把 `BACKUP_FILE` 上传至**所有者的私有 Library**，确认保存成功并记住 Library 中的确切文件名称/引用。已有备份时先检查、更新同一个备份版本或另存带日期的新文件，不能用未配对的空文件覆盖有效备份。

这份文件不含 AppSecret、访问令牌、消息正文。机器人配置另外安全保管；不要把密钥放到这份备份、GitHub、公开发行包或群聊中。规则及表情包更新后也单独备份。消息历史按所有者授权使用 SQLite 一致性备份。

## 2. 云电脑清空后恢复，而不是先配对

1. 从 GitHub 恢复源码，安装依赖，确认没有旧 listener 并行运行。
2. 恢复**原机器人**的有效 `credentials.json`。如果没有之前授权的可信配置，让使用者安全提供，不要猜，不要回显密钥。配置目录权限 700、文件权限 600。
3. 在所有者的私有 Library 找到刚才保存的确切绑定备份，下载到新工作目录的私有位置。只接受来自这个所有者、此前配对成功后保存的备份；不接受陌生人提供的身份记录。
4. 将下载的文件路径设为 `BACKUP_FILE`，执行如下命令以核对机器人并恢复绑定。

```bash
# BACKUP_FILE 是实际下载的可信私有备份文件，不是示例路径
export DOTQQ_PRIVATE_DIR="${DOTQQ_PRIVATE_DIR:-$PWD/.private}"
export BACKUP_FILE="/实际下载路径/QQBridge-私聊绑定备份.json"
python - <<'PY'
import hashlib, hmac, json, os
from pathlib import Path

private = Path(os.environ["DOTQQ_PRIVATE_DIR"])
target = private / "binding.json"
if target.exists():
    raise SystemExit("已有绑定：保留并检查，不覆盖")
cfg = json.loads((private / "credentials.json").read_text())
app_id = cfg.get("appId")
if not isinstance(app_id, str) or not app_id:
    raise SystemExit("机器人配置无效")
backup = json.loads(Path(os.environ["BACKUP_FILE"]).read_text())
actual_hash = hashlib.sha256(app_id.encode()).hexdigest()
expected_hash = backup.get("app_id_sha256")
if (backup.get("format") != "DotQQBridge binding backup v1"
        or not isinstance(expected_hash, str)
        or not hmac.compare_digest(actual_hash, expected_hash)):
    raise SystemExit("备份与当前机器人不匹配，不能恢复")
b = backup.get("binding")
if not isinstance(b, dict):
    raise SystemExit("无效绑定备份")
owner = b.get("ownerOpenId")
if b.get("status") != "reply_accepted" or not isinstance(owner, str) or not owner:
    raise SystemExit("无已验证绑定，不能恢复")
private.mkdir(parents=True, exist_ok=True, mode=0o700)
fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    json.dump({"status": "reply_accepted", "ownerOpenId": owner, "at": b.get("at")}, f)
print("已恢复私聊绑定")
PY
```

5. 不运行 `pair.py`，直接正常启动 `python -u src/bridge.py listen`，另一个终端执行 `python src/bridge.py status`。确认鉴权成功、握手 READY 或 RESUMED、listener_running=true，再处理本人新消息。可让使用者发一句测试消息验证真实收发。
6. 如果没有可信备份、配对状态不是成功、机器人改变或校验不通过，停止恢复该绑定，**此时才询问使用者重新配对**。不要降级成按昵称或群 OpenID 猜测身份。

恢复绑定不等于恢复历史消息。历史队列、规则和表情包须从各自的私有备份恢复；缺失就如实说明。未经核验的群聊身份、群设置不继承，历史状态不确定的消息不要自动重发。

## 3. 给负责定时任务的 Dot 的一句话

> 每次唤醒先检查源码、原机器人配置和已验证绑定。若云电脑重置，首先从 Git 恢复源码、从使用者授权的私有存储恢复配置及绑定，严格按本页第 2 节核验；成功就直接启动监听，不要求使用者重新配对。首次配对成功或规则、表情包更新后，按第 1 节保存相应私有备份并确认完成。缺少可信绑定才向使用者申请重新配对。恢复不了历史数据时如实说明，不重复发送不确定的旧消息。
