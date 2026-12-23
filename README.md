# Mailvalet

[![CI](https://github.com/zekby/mailvalet/actions/workflows/ci.yml/badge.svg)](https://github.com/zekby/mailvalet/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

An MCP server giving AI agents scoped access to your own mailbox or dedicated agent inboxes. Set access levels, per-agent rules, human send approvals, prompt-injection shielding, and store zero mail.

**Don't want to manage a deployment?** Start free on [mailvalet.app](https://mailvalet.app).

[Website](https://mailvalet.app) | [Docs](https://mailvalet.app/docs) | [Security](https://mailvalet.app/security) | [Self-host](#self-host) | [Architecture](ARCHITECTURE.md)

![Mailvalet](public/og.png)

## Connect an agent

MCP endpoint: `https://mailvalet.app/mcp` (or `https://<your-host>/mcp`; one-click Cursor and VS Code links on [/docs](https://mailvalet.app/docs#clients)).

- **Claude / ChatGPT:** add the URL as a custom connector and sign in via OAuth.
- **Claude Code:** `claude mcp add --transport http mailvalet https://mailvalet.app/mcp`
- **Cursor** (`~/.cursor/mcp.json`): `{ "mcpServers": { "mailvalet": { "url": "https://mailvalet.app/mcp" } } }`
- **Codex:** `codex mcp add mailvalet --url https://mailvalet.app/mcp && codex mcp login mailvalet`
- **Keys and managers:** create `mvk_...` bearer keys in the panel, or use an `mvm_...` manager key at `/mcp/manage` ([guide](src/manage/README.md)).

## Features

| Level | Opens |
|---|---|
| `codes` | `get_code` only: sign-in codes and confirm links, never a mail's text. |
| `read` | Search and read mail (`search_mail`, `read_mail`, `get_attachment`). |
| `draft` | Also write drafts (`draft_mail`) and organize mail (`organize_mail`). Nothing leaves. |
| `ask` | Also send (`send_mail`), after your yes in the panel for each mail. |
| `full` | Also send without asking, inside the send rules. |

A mailbox can also hold all its agents to outreach limits: how many new people they write to a day and an hour, how soon the same person or company again, and how many links.

Grants narrow access by folders, DMARC-verified senders, recipients, recency, send caps, expiry, and a global pause switch. Where a mail server's own results cannot be trusted (Microsoft 365, Outlook.com, your own server), Mailvalet checks the sender's DKIM and DMARC itself over DNS over HTTPS, within a fixed budget per call.

- **8 MCP tools** ([contracts](src/tools/README.md)): `list_mailboxes`, `search_mail`, `read_mail`, `get_attachment` (inline text, PDF, images, calendar invites), `get_code`, `draft_mail`, `send_mail`, `organize_mail`, plus MCP Tasks and Events (polling and webhooks).
- **Agent inboxes** ([details](src/gate/README.md), [domains](src/domains/README.md)): dedicated agent addresses, stamped and isolated inside your mailbox, on a domain you prove with one TXT record. Mail comes in for free through your own Cloudflare account with the [relay Worker](deploy/cloudflare-email-relay/README.md), your Resend account, the copy's Cloudflare Email Routing where it offers it, or its own MTA (MTA Hooks); it goes out through Cloudflare, your SMTP login or your Resend key. Optional shared domains (`INBOX_DOMAINS`) give a few reply-only inboxes per person with abuse caps. Inboxes pause and move to another mailbox.
- **Panel controls**: end an agent's webhooks, sign out other browsers, export activity as CSV or JSON Lines, check a mailbox's login and folders now, edit a waiting send before approving it (revision-guarded), switch each notice mail, and add a notice webhook signed as Standard Webhooks.
- **Mail providers** ([sign-in setup](docs/mailbox-sign-in.md)): JMAP, IMAP/SMTP over TLS with app passwords, plus Microsoft 365, Outlook and Gmail OAuth sign-in.
- **Telegram** ([rules](src/telegram/README.md)): sends waiting and security alerts on your phone, `/pause` and `/lock`, and an opt-in yes after the draft is shown. One secret, `TELEGRAM_BOT_TOKEN` (`bun run telegram`).
- **Zero mail storage** ([security](https://mailvalet.app/security)): proxies live from your mail server, strips hidden HTML/text, fences bodies as data, and logs only IDs and counts.

## Self-host

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zekby/mailvalet)

Fits Cloudflare's free plan: 1 Worker, 1 D1. Stores no mail. Full guide: [docs](https://mailvalet.app/docs#self-host) ([llms.txt](https://mailvalet.app/llms.txt)).

<details>
<summary>Cloudflare (button or CLI)</summary>

Set `PUBLIC_URL` (clean `https://` origin), `TOKEN_KEY` (`openssl rand -base64 32`), `AUTH_SECRET` (`openssl rand -base64 48`), and `SIGN_IN_ALLOW` (emails, `*@domain`, or `*`). From a clone, run `bun install && bun run setup` to deploy and `bun run upgrade` to pull updates. Every optional var, secret and binding: [/docs#settings](https://mailvalet.app/docs#settings) (`src/core/env-keys.ts`).

</details>

<details>
<summary>Docker / VPS</summary>

Copy `.dev.vars.example` to `.env`, fill in the secrets, uncomment `PUBLIC_URL` and `CONTACT_EMAIL`, and run `docker compose up -d` (SQLite in `/data`, health check at `/healthz`). Every commented line is an optional setting the server reads. Behind a reverse proxy, set `CLIENT_IP_HEADER` and pass `Host` on.

</details>

<details>
<summary>Deploy with a coding agent</summary>

`"Clone https://github.com/zekby/mailvalet, read https://mailvalet.app/llms.txt, and deploy my copy to Cloudflare or Docker."`

</details>

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

## License

[GNU AGPL-3.0](LICENSE). Commercial licenses are available on request.
