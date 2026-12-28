# DotQQBridge

[简体中文](README.md)

**Bring your own Dot into QQ! (ฅ'ω'ฅ)**

Hi there, I'm 31! DotQQBridge connects an official QQ bot to your ChatGPT Dot, so you can chat, ask for help, get notifications, and share cute stickers without keeping ChatGPT open all day.

It's still the same Dot you know, not another model using a separate LLM API.

## What can it do?

- Chat directly with your Dot and receive its notifications.
- Customize conversational preferences, kaomoji, and multi-part replies.
- Collect, tag, and search your own stickers, and send small images or files.
- Preserve received messages and delivery states in SQLite across restarts.
- Try the optional group chat module, disabled by default.

The bridge handles messages and queues; your Dot understands the conversation and generates replies. It uses a five-minute scheduling cycle (the **55 relay**) with waiting during available runtime. Response time depends on the platform's scheduling, rather than a guaranteed instant event-triggered wake-up. See [how the relay works](docs/operations-55.md).

## Quick start

You'll need your own [official QQ bot](https://q.qq.com/) and a ChatGPT Dot. Linux / Python 3.12 is the tested environment; Python 3.10+ is supported and Windows users can use WSL or Linux.

```bash
git clone https://github.com/3031637853/DotQQBridge.git
cd DotQQBridge
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt

export DOTQQ_PRIVATE_DIR="${DOTQQ_PRIVATE_DIR:-$PWD/.private}"
install -d -m 700 "$DOTQQ_PRIVATE_DIR"
if [ ! -e "$DOTQQ_PRIVATE_DIR/credentials.json" ]; then
    install -m 600 config/credentials.example.json "$DOTQQ_PRIVATE_DIR/credentials.json"
fi
chmod 600 "$DOTQQ_PRIVATE_DIR/credentials.json"
```

If you already use an external directory such as `$HOME/.local/share/dotqqbridge`, set `DOTQQ_PRIVATE_DIR` to that directory before running the commands above to keep your pairing. For a new bot, enter its AppID and AppSecret as `appId` and `clientSecret` in `.private/credentials.json` unless already configured.

If you delegate setup to a Dot, [project instructions](AGENTS.md) require explicit permission before the assistant reads the file. The bridge uses it to authenticate. If you supply both values for setup, the assistant can write them directly without reading them back. Messages and uploaded archives may retain secrets. Keep configured archives private.

Pair your new bot once in your QQ direct chat and start the listener.

```bash
python src/pair.py
python -u src/bridge.py listen
```

Check its state in a second terminal using the same private directory:

```bash
python src/bridge.py status
python src/bridge.py pending
```

Connect your Dot following the [deployment guide](docs/deployment.md) and [Dot task setup](docs/automation-prompt.md) (Chinese). Say hello in QQ and see your Dot reply! (｡･ω･｡)

## Learn more

- [Architecture](docs/architecture.md), [55 relay](docs/operations-55.md)
- [Conversational preferences](docs/conversation-guide.md), [sticker library](docs/sticker-library.md)
- [Troubleshooting](docs/troubleshooting.md), [verification](docs/verification.md)
- [Optional group chat](docs/group-chat.md)

Group chat is experimental. A Dot may know private information about its owner, so group chat can lead to unintended disclosure. **We recommend direct conversations for Dots with private context.** The historical MCP Events experiment is inactive and is not needed for normal operation.

## Contributing

Ideas and improvements are welcome! Run the offline tests without real QQ credentials:

```bash
python -m unittest discover -s tests -v
```

See [contributing](CONTRIBUTING.md) and [security and privacy](SECURITY.md) for details.

MIT [license](LICENSE). Private runtime data and personal sticker files are kept out of the public repository.

May every Dot find its own little home. (*´▽`*)
