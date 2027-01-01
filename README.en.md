# DotQQBridge

[简体中文](README.md)

**Bring your own Dot into QQ! (ฅ'ω'ฅ)**

DotQQBridge connects an official QQ bot to your ChatGPT Dot, so you can chat, ask for help, get notifications, and share cute stickers without keeping ChatGPT open all day.

It's still the same Dot you know, not another model using a separate LLM API.

## What can it do?

- Chat directly with your Dot and receive its notifications.
- Customize conversational preferences, kaomoji, and multi-part replies.
- Collect, tag, and search your own stickers, and send small images or files.
- Preserve messages and reply states in SQLite (local mode) or a private Site database (direct mode); backups and migration are separately verified.
- Try the optional group chat module, disabled by default.

The recommended path is a private owner-only Site, built from the fixed auditable [template](sites/qq-direct/README.md). The Site maintains the QQ WebSocket through an authorized, finite HTTP stream consumed by your Dot's cloud computer. It accepts, deduplicates and stores messages, wakes the same Dot with MCP Events, and lets it read and send replies using two direct tools. The **55 relay** checks real connection health and handles messages missed by event delivery. “55” is the historical name, not a five-minute requirement: the Dot checks the recurring intervals actually supported by the current account, explains the recovery-latency and task-frequency trade-off, asks the owner to choose, and configures the chosen interval. Use a manual-check fallback if scheduled tasks are unavailable. Do not assume every plan has the same capability. Both paths share one atomic reply ledger keyed by the actual QQ message ID; do not use message text or timestamps for deduplication, and do not run two WebSocket sessions concurrently. Local WebSocket + SQLite remains a fallback. See [the complete Dot installation guide](docs/dot-install-guide.md) and [how the 55 relay works](docs/operations-55.md).

## Security and review

Review the open source, fixed template, [security notes](SECURITY.md), and actual [verification evidence](docs/verification.md). The design enforces a private owner boundary, signed replay-protected hold requests, a persistent ID ledger, atomic reply reservations, and private encrypted storage. No project can be guaranteed absolutely safe on every deployment. If you have concerns, audit the source and run the tests before authorized setup rather than assuming the unfamiliar project is unsafe; do not bypass the platform's permission or lifecycle boundaries.

## Quick start

**You only need a ChatGPT Dot and your own official QQ bot. Let your Dot handle the setup.**

Create your bot at the [QQ Open Platform](https://q.qq.com/) and obtain its AppID and AppSecret.

### Option 1: Let your Dot set it up (easiest)

1. Send your Dot the [project ZIP](https://github.com/3031637853/DotQQBridge/archive/refs/heads/main.zip), or send the repository link so it can download the project itself.
2. In your private Dot chat, provide the bot's AppID and AppSecret and authorize their use for setup.
3. Ask your Dot to deploy DotQQBridge and connect it to QQ following the project instructions.

Your Dot reviews the fixed Site template, provisions its own private Site after you authorize the required secrets, runs the supported cloud client and configures the fallback schedule. Follow its instructions to complete or verify the one-time QQ pairing.

### Option 2: Configure locally first (no plaintext credentials in chat)

1. [Download the ZIP](https://github.com/3031637853/DotQQBridge/archive/refs/heads/main.zip) and extract it.
2. Create a `.private` folder in the project root, copy `config/credentials.example.json` into it, and rename the copy to `credentials.json`.
3. Fill in your own bot credentials:

   ```json
   {
       "appId": "your AppID",
       "clientSecret": "your AppSecret"
   }
   ```

4. Zip the configured project and send it **privately to your own Dot**, asking it to complete the setup and QQ pairing.

The bridge reads the configured file directly; the assistant does not need to open or echo the credentials. Both methods provide the credentials to your Dot's execution environment, so keep configured ZIP files private.

### What's next?

Complete pairing in your own QQ direct chat as prompted by your Dot. Then say hello! (｡･ω･｡)

For installation, your Dot should execute the [installer runbook](docs/dot-install-runbook.md) and [step-by-step guide](docs/dot-install-guide.md), asking for specific owner approvals when necessary, not handing the entire deployment back to you. For the local fallback, see the [deployment guide](docs/deployment.md), [project instructions](AGENTS.md), and [Dot task setup](docs/automation-prompt.md). Existing configuration and pairings can be reused. If MCP Events access is not yet confirmed, your Dot should actively request the specific subscription approval, complete any required native confirmation, then resume installation and testing. Pending approval is not a refusal or proof of ineligibility.

### Keep the QQ listener healthy

The cloud computer may pause between scheduled checks, interrupting the QQ listener while the database still reports its last ready state. Have your Dot answer already-received messages first, then verify the actual stream lock, recent chunks, independent Site lease and QQ heartbeat (or the single local listener in fallback mode). Restore a stopped holder normally and verify the new handshake. Never double-login. Other scheduled monitoring tasks can share the same check. See the [55 handoff plan](docs/operations-55.md).

### A little backup for your Dot (｡･ω･｡)

A Dot's cloud computer can lose its working directory or be reset; no fixed cleanup interval has been confirmed. The source can be downloaded again, but local-only pairing records, conversation preferences, queues, and stickers may be lost. Ask your Dot to keep the necessary recovery data in private, durable storage after pairing and whenever settings or stickers change. Keep bot secrets separately protected and never commit them to a public repository.

After a reset, restore the source and the same bot's configuration, then verify a trusted pairing backup. If the backup is missing, pair again. See [recovery without pairing again](docs/cloud-recovery.md).

## Learn more

- [Architecture](docs/architecture.md), [55 relay](docs/operations-55.md)
- [Conversational preferences](docs/conversation-guide.md), [sticker library](docs/sticker-library.md)
- [Troubleshooting](docs/troubleshooting.md), [verification](docs/verification.md)
- [Optional group chat](docs/group-chat.md)

Group chat isn’t generally recommended, mainly because private information can slip out more easily. If that isn’t a concern for you, group chat is still an option! QwQ. See the setup guide above. The historical Tunnel and public QQ Webhook experiments are inactive. Private Sites direct QQ receiving and sending have been verified on real owner messages; the v7 hardened template also has passing offline tests and a real resumed connection. Five real v7 private messages measured 18.317–27.224 seconds from the QQ-supplied timestamp to API acceptance (median 21.525 seconds). Site-to-cloud observation of the same event was 243–251ms, subject to clock differences. This is not a latency guarantee. Group-mode, long-term availability and wider deployment still need their own verification. The normal 55 relay remains available. See the [Sites deployment and evidence guide](docs/sites-mcp-events.md).

## License

The project is open source under the [MIT License](LICENSE).
