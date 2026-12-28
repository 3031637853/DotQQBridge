# DotQQBridge

[简体中文](README.md)

> Group chat use is not recommended because private owner information may be inadvertently disclosed. Prefer the owner's direct conversation.

A small, private bridge between an official QQ bot and a ChatGPT Dot. It uses the QQ gateway for durable one-to-one messages and a regular, five-minute Dot scheduling cycle to process them. There is no additional LLM API integration.

**What works:** first-time owner pairing, single-owner C2C inbox, SQLite message history, grouped text replies, direct owner notifications, private media handling, and a versioned conversational preference file. Incoming sticker images can be manually classified by the Dot, described, tagged and searched.

**What does not:** direct event-triggered Dot wake-up via MCP has not been validated. The experimental code is inactive; no Tunnel or subscription is required for the normal deployment. Five-minute scheduling and brief WebSocket RESUME recovery are not a promise of continuous uptime or perfect message delivery.

## Quick start

Linux / Python 3.12 is the tested environment.

    python -m venv .venv
    source .venv/bin/activate
    python -m pip install -r requirements.txt
    export DOTQQ_PRIVATE_DIR="$HOME/.local/share/dotqqbridge"
    install -d -m 700 "$DOTQQ_PRIVATE_DIR"
    install -m 600 config/credentials.example.json "$DOTQQ_PRIVATE_DIR/credentials.json"

Create your own QQ bot at the official [QQ Open Platform](https://q.qq.com/). Fill the private credentials file using a trusted editor. Do not put secrets in this repository or send them in chats. Run:

    python src/pair.py
    python -u src/bridge.py listen

Use the one-time challenge in your own QQ conversation to pair; start the listener only after successful pairing. In another terminal that uses the same private directory:

    python src/bridge.py status
    python src/bridge.py pending

Configure a Dot task as described in [the scheduling guide](docs/automation-prompt.md) and [deployment guide](docs/deployment.md) (Chinese). The running Dot, rather than this program, generates replies. Use actual pending ordinals and standard input, not untrusted shell interpolation.

## Offline testing

    python -m unittest discover -s tests -v
    python -m unittest discover -s experiments/mcp_events -p 'test_*.py' -v

The tests use synthetic fixtures and do not require live QQ credentials. The Linux integration tests and real account checks are distinguished in [verification](docs/verification.md). Please see [security](SECURITY.md) before opening an issue.

## License

MIT. Third-party dependencies retain their own licenses. Private running data and user-provided sticker files are deliberately excluded from the source repository.

The optional [group chat module](docs/group-chat.md) separates group and private history, identifies the paired owner within each group, and keeps instruction permission and owner privacy as independent rules. It is disabled by default; live group integration has not been verified.
