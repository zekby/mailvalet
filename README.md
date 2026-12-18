# Mailvalet

[![CI](https://github.com/zekby/mailvalet/actions/workflows/ci.yml/badge.svg)](https://github.com/zekby/mailvalet/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

An MCP server that gives AI agents scoped access to your own mailbox. Connect a mailbox with an app password, choose an access level per agent and mailbox, and narrow grants with folder, sender, recipient, age and send rules. A web panel tracks mailboxes, agents, pending approvals and every tool call.

[Website](https://mailvalet.app) | [Host your own](#host-your-own) | [Docs](https://mailvalet.app/docs) | [Security](https://mailvalet.app/security) | [Architecture](ARCHITECTURE.md)

![Mailvalet](public/og.png)

## Host your own

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zekby/mailvalet)

Fits Cloudflare's free plan (1 Worker, 1 D1). Copies the repo, makes D1, runs migrations, and deploys.

- `PUBLIC_URL`: clean `https://` origin (never read from requests; empty fails the build).
- `TOKEN_KEY` (`openssl rand -base64 32`; keep a backup) & `AUTH_SECRET` (`openssl rand -base64 48`): unset returns 503.
- `SIGN_IN_ALLOW`: allowed emails, `*@domain`, or `*` for anyone (unset closes sign-in).
- `PDF_TEXT`: `off` gives PDFs as links. Reading a PDF can pass the free plan's 10 ms of CPU a request; set it there.

Other paths ([full guide](https://mailvalet.app/docs#self-host), [llms.txt](https://mailvalet.app/llms.txt)):

- **Terminal:** `bun install && bun run setup` (run again, it keeps your keys; `--rotate` makes new ones)
- **Docker / VPS:** copy `.dev.vars.example` to `.env` (add `PUBLIC_URL`, `CONTACT_EMAIL`) and run `docker compose up -d` (`/data` SQLite, `/healthz`). Behind a reverse proxy, set `CLIENT_IP_HEADER` to a header the proxy overwrites, and have it pass `Host` on.
- **Update:** `bun run upgrade` (merges `upstream/main`)
- **Coding agent:** `"Clone https://github.com/zekby/mailvalet, read https://mailvalet.app/llms.txt, and deploy my copy to Cloudflare or Docker."`

<details>
<summary>Per-user daily call limits (operator D1 SQL)</summary>

Default: `DAILY_CALLS` (2000) calls/UTC day. Set a limit or `NULL` for none (`DELETE FROM call_limit WHERE user_id = ...` resets):

```sh
bunx wrangler d1 execute mailvalet --remote --command "INSERT INTO call_limit (user_id, daily_calls) SELECT id, NULL FROM \"user\" WHERE email = 'person@example.com' ON CONFLICT (user_id) DO UPDATE SET daily_calls = excluded.daily_calls"
```

</details>

A Cloudflare Worker (Hono, D1, better-auth) with a React panel (`web/`). It speaks JMAP, or IMAP and SMTP where there is no JMAP, and stores no mail.

```text
agent (MCP client) --HTTPS /mcp--> Worker --JMAP, or IMAP and SMTP over TLS--> your mail server
person (browser)   --/panel------> Worker --D1: grants, rules, waiting sends, call record
```

## Access levels and rules

| Level | Opens |
|---|---|
| `codes` | `get_code` only: sign-in codes and confirm links, never a mail's text. |
| `read` | Search and read mail (`search_mail`, `read_mail`, `get_attachment`). |
| `draft` | Also write drafts (`draft_mail`) and organize mail (`organize_mail`). Nothing leaves. |
| `ask` | Also send (`send_mail`), after your yes in the panel for each mail. |
| `full` | Also send without asking, inside the send rules. |

Grants can have an expiry and narrowing rules:

- **Reading and sorting:** `folders` (Trash and Junk stay hidden unless picked), DMARC-verified `from` senders, `to`/Cc recipients, recent `days`, sign-in mail visibility (`codes`), and moving to `trash` or `junk`.
- **Sending:** allowed recipients (`to`), `replyOnly`, allowed `from` addresses, and 24-hour cap (`perDay`, default 50). Agents send only drafts they wrote via `draft_mail`.
- **Global pause:** one switch in the panel refuses all agent calls immediately.

## The tools

| Tool | Needs | Does |
|---|---|---|
| `list_mailboxes` | any grant | Mailboxes this agent reaches, levels, rules, send addresses and folders. |
| `search_mail` | `read` | Search by words, sender, recipient, subject, folder, date, unread, flagged, attachments. |
| `read_mail` | `read` | One mail or its whole thread as plain text, fenced as data. |
| `get_attachment` | `read` | Text, HTML and PDF text, pictures and calendar invites inline; others as a 10-minute download link. |
| `get_code` | `codes` | Newest sign-in code (digits or alphanumeric) or confirm link and sender address. |
| `draft_mail` | `draft` | Write or replace a draft from Markdown (new, reply, reply all, forward). |
| `send_mail` | `ask` / `full` | Send a draft this agent wrote; waits for approval under `ask` or `ask_first`. |
| `organize_mail` | `draft` | Mark read, unread or flagged, and move between folders. |

Only tools opened by live grants are listed. Every answer returns JSON text and `structuredContent` matching `outputSchema`. Answer contracts: [src/tools/README.md](src/tools/README.md).

## Tasks and events

- **Tasks:** Under `ask`, `send_mail` returns a task (`tasks/get` checks approval, `tasks/cancel` withdraws). Clients without tasks receive `waiting_for_person` and re-call `send_mail`.
- **Events:** New mail in a folder, reported as mailbox id and mail id. Poll with `events/poll` (`mail.received`) or register an https URL with `events/subscribe` (`mail.received.webhook`, delivered within ~1 minute). Requires `read` and enforces grant rules.

## Mail servers

Requires an app password, or a provider sign-in where the copy has a client for it (Microsoft 365 and Outlook, Gmail: [docs/mailbox-sign-in.md](docs/mailbox-sign-in.md)), and one of:

- **JMAP.** Tested against [Stalwart](https://stalw.art).
- **IMAP and SMTP.** IMAP over TLS (993); SMTP over TLS (465) or STARTTLS (587). Tested against [GreenMail](https://greenmail-mail-test.github.io/greenmail/).

Discovery tries JMAP first, then IMAP/SMTP (including when JMAP rejects the password). Server hosts can also be entered manually.

Sender (`from`) rules match only when the server wrote a DMARC pass for the sender's domain (`dmarc=pass header.from=...`) at the top of headers, with at most one external hop above it.

Over IMAP: moving mail assigns a new id (`new_ids` in `organize_mail`) and triggers events in the destination folder; mailboxes send as their own address only; large-mailbox attachment searches check newest mail and set `incomplete`; multi-mail threads require `OBJECTID` or `X-GM-EXT-1`; a provider without app passwords connects only through a provider sign-in this copy has set up.

## Agent inboxes

On a Cloudflare copy, an agent can get an address of its own (`billing-bot@agents.example.com`). Cloudflare Email Routing hands its mail to the Worker, which checks the sender, stamps the mail and writes it into a folder of a mailbox you connected. The agent sees only that stamped mail and sends only as that address. Setup and guarantees: [src/gate/README.md](src/gate/README.md).

## Connect an agent

MCP endpoint: `https://<your-host>/mcp` (hosted copy: `https://mailvalet.app/mcp`). One-click Cursor and VS Code install links are on [/docs](https://mailvalet.app/docs#clients) and in your panel.

- **Claude / ChatGPT:** add the URL as a custom connector and sign in via OAuth.
- **Claude Code:**
  ```sh
  claude mcp add --transport http mailvalet https://mailvalet.app/mcp
  ```
- **Cursor** (`~/.cursor/mcp.json`):
  ```json
  { "mcpServers": { "mailvalet": { "url": "https://mailvalet.app/mcp" } } }
  ```
- **Codex:**
  ```sh
  codex mcp add mailvalet --url https://mailvalet.app/mcp && codex mcp login mailvalet
  ```
- **Key agents:** create a key in the panel and send `Authorization: Bearer mvk_...`.
- **Managers:** an `mvm_...` key from the panel sets up agents and access at `/mcp/manage`: [how](src/manage/README.md).

## Project layout

```text
src/
  index.ts        Worker entrypoint and routes
  core/           Env, crypto, logs, errors
  auth/           OAuth server, sessions, mvk_ keys
  guards/         Rate limits, quotas, daily sweep
  grants/         Permission rules, consent, grant store
  mail/           Protocol-neutral server, DMARC, drafts, send, files
  jmap/           JMAP client
  imap/           IMAP (imapflow) and SMTP (nodemailer)
  mailboxes/      Discovery, connect, reconnect notices
  manage/         /mcp/manage: a manager's tools
  mcp/            /mcp route, call gate, tasks, activity log
  tools/          The 8 MCP tools
  asks/           Approval of ask-level sends
  events/         MCP Events (polled, webhooks)
  gate/           Agent inboxes: Email Routing gate, stamp, inbox view
  text/           HTML cleaning, fencing, codes, Markdown drafts
  panel/          Panel API and its D1 queries
  pages/          Public pages, /llms.txt, sign-in views
  server/         Standalone Bun + SQLite server (Docker/VPS)
  testing/        In-memory D1, fake JMAP, MCP and GreenMail helpers
web/              React + Vite + shadcn panel (own bun.lock)
ui/               Design tokens and page styles
migrations/       D1 SQL migrations
scripts/          Build, setup, upgrade and deploy helpers
public/           Static assets and built output
```

## Run it locally

Requires Bun.

1. `bun install`
2. Copy `.dev.vars.example` to `.dev.vars`: fill it in (`SIGN_IN_ALLOW=*`) and add `PUBLIC_URL=http://localhost:8787` and `CONTACT_EMAIL=you@example.com`.
3. `bun run migrate:local`
4. `bun run build:web`, then `bun run dev` (`http://localhost:8787`). For panel HMR, also run `bun run dev:web` (or `bun run --cwd web dev:mock` for mock data).

Without `SMTP_PASSWORD`, sign-in codes print to the dev server log.

## Checks

- `bun run check`: every CI check.
- Tests run against in-memory D1 and a fake JMAP server (`src/testing/`).
- CI runs `bash scripts/test-mail.sh` with Docker and OpenSSL 3. Each run starts GreenMail on loopback with a temporary TLS certificate and runs the test suite. For a separate test server, set `MAIL_TEST_HOST` and `MAIL_TEST_CA` (the path to its PEM CA certificate).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[GNU AGPL-3.0](LICENSE). Commercial licenses are available on request.
