# 停止的 MCP Events 实验快照

只保留我们编写的独立协议实验与合成队列测试；不能从这份实验直接连接真实 QQ、真实 Tunnel 或回调。默认 fixture mode，live 与生产队列模式均禁用。真正交付路径是 src/bridge.py 的55运行方案。

    cd experiments/mcp_events
    python -m unittest -v test_server

实验涵盖 initialize/discover、events/list、subscribe、unsubscribe、官方 Standard Webhooks HMAC 签名、固定事件ID重试、私有队列过滤、模拟 challenge、持久订阅跨重启。正式生产时还需认证、可靠回调网络及生命周期配置。真实试验回调403，未解决。出于用户决定停止，实际运行的 Tunnel 客户端、密钥、回调地址、账号、生产数据、可启动的现场连接配置都不纳入交接。
