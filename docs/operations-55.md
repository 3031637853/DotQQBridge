# 55 接力方案

1. QQ WebSocket listener 唯一进程，正常持久化收件；Dot 定时任务每300秒唤醒。
2. 每次定时检查先验证 bridge.py status 的真实 listener_running；缓存 ready 不能代替进程锁与握手。若进程已退出，恢复唯一 listener，等待新的 READY/RESUMED，再确认进程存活并读取 pending。未恢复则如实记录。
3. pending 读取真实消息；wait --seconds 20 等待（内部每0.25秒查 SQLite，最多120秒可配）。有消息就尽快生成答复、按 ordinal 安全真实回复。
4. 回复后再次验证监听，继续短等待至下一计划轮次，离开时再次检查；空队列不通知。其他到期监控同时检查监听，合并同轮检查；主人直接消息优先，不重叠创建多个 listener。
5. 主人最新要求长期55，无截止，直到主人更改。不设自动结束；失败连续出现时告知一次。
6. 用户若停止，暂停定时唤醒、让 listener 正常退出；除非明确要求不删历史。

## 修改原因与实例

云电脑可能在两次定时唤醒之间暂停，QQ listener 容易中断；状态库可能仍保留上次连接的 ready，因此空队列不代表没有用户消息。正常重启后，短期 RESUME 可能补收网关事件，但不能承诺所有离线消息都能找回。每次检查都同时核验 listener_running、握手和 possible_gap，异常先恢复并重新读取待处理消息。

检查顺序：

```sh
# 从项目根目录执行，沿用自己已有的 DOTQQ_PRIVATE_DIR 环境变量。
python src/bridge.py status
# 仅当 listener_running=false 时，在正常的独立命令会话启动：
python -u src/bridge.py listen
# 在另一正常命令会话等待握手后：
python src/bridge.py status
python src/bridge.py pending
```

重新连接后确认 handshake.event 为 READY 或 RESUMED、handshake.at 为本次新握手时间，gateway 状态为 ready 且 listener_running=true。若不是新连接，则应查看真实存活进程及其当前状态；不要为刷新时间戳强制重启健康监听。若出现 possible_gap，记录可能漏收，不自动重发历史。可结合已验证的主人新消息确认真实收发；平时不发送无意义测试通知。

## 边界
每轮准点且可靠时，5分钟检查接5分钟监听理论上近似连续。实际可能延迟或回收，短暂断线 RESUME 能恢复部分历史，长时间睡眠不保证。不能承诺全天无缝或零额度消耗。

半小时实际13:10–13:40试验：同一活跃根线程期间 listener 观察为 ready，无观察到 gap；7条真实QQ首回复入队到接受中位17.62秒，最大39.94秒。此非独立冷启动测试，不代表所有时刻的可靠性。

迁移：先结束旧监听、SQLite backup、安全复制授权绑定及数据库，核对同一数据目录，不并排启动两个监听器。源码不包含生产数据库。
