# Architecture

Mailvalet is one Cloudflare Worker and one D1 database between AI agents (MCP clients) and a person's own mail server: JMAP (RFC 8620, 8621), or IMAP and SMTP.

```
agent (MCP client) --HTTPS /mcp--> Worker --JMAP, or IMAP and SMTP over TLS--> the person's mail server
person (browser)   --/panel------> Worker --D1: who may reach which mailbox, and what each agent did
person (Telegram)  --/telegram/webhook--> Worker --Bot API--> the person's chat
sender --SMTP--> Email Routing --email()--> gate --> a connected mailbox's folder (agent inboxes)
```

No mail is stored: every read and write goes to the mail server in the call.

## Parts

| Path | What it does |
|---|---|
| `src/index.ts` | Routes: sign-in, `/consent`, `/panel`, `/api/panel`, `/mcp`, `/mcp/manage`, `/file/:token`; `email` handler. |
| `src/core/` | `env.ts`, `setup.ts` (503 until set up), `crypto.ts`, `bounded.ts`, `later.ts`, `logs.ts` (Sentry/console), `said.ts`, `shield.ts`, `metrics.ts`. |
| `src/auth/` | better-auth `auth.ts`, `allow.ts` (`SIGN_IN_ALLOW`), `session.ts`, pause/delete `account.ts`, `providers.ts`, `mvk_` `agent-keys.ts`. |
| `src/guards/` | Abuse `limits.ts`, `attempts.ts`, daily call `quota.ts`, daily `sweep.ts`. |
| `src/mcp/` | `POST /mcp` (`route.ts`), `server.ts`, call gate (`call.ts`), MCP Tasks (`tasks.ts`), `activity.ts`. |
| `src/tools/` | The 8 tools (`README.md`: answer names). `kit.ts` is the contract; `view.ts` checks every read against the grant. |
| `src/manage/` | `POST /mcp/manage`: a manager's 11 tools (`README.md`). No mail tool. |
| `src/grants/` | Permission `rules.ts` (pure) and D1 `store.ts` (the last grant gone ends an OAuth agent's sign-in). |
| `src/mail/` | Neutral `server.ts`, `model.ts`, DMARC `verified.ts`, `send.ts`, `drafts.ts`, `sending.ts`, send `slots.ts`, `files.ts`. |
| `src/jmap/` | Mail server over JMAP. |
| `src/imap/` | Mail server over IMAP and SMTP, loaded when needed. Mail id: folder, UIDVALIDITY, UID (`ids.ts`). |
| `src/mailboxes/` | `discover.ts`, `connect.ts`, provider sign-in `oauth/`, hosts (`providers.ts`, `provider.ts`), `store.ts`, `reconnect.ts`. |
| `src/asks/` | Sends waiting for a yes (`store.ts`, `run.ts`, `tasks.ts`). |
| `src/events/` | MCP Events: polled `received.ts`, webhooks (`hooks.ts`, `watch.ts`). |
| `src/gate/` | Agent inboxes (`README.md`). |
| `src/telegram/` | The person's Telegram chat (`README.md`). |
| `src/files/` | `get_attachment` readers, loaded on use: `pdf.ts` (`unpdf`, text), `image.ts` (header), `invite.ts` (`ical.js`, not expanded). |
| `src/text/` | `clean.ts`, `hidden.ts`, `invisible.ts`, `fence.ts`, sign-in `codes.ts`, draft `markdown.ts`. |
| `src/panel/` | Panel API (`api.ts`, `types.ts`), `routes/`, D1 `queries/`. The app is `web/`. |
| `src/pages/` | Static pages (`scripts/pages.ts`), sign-in, consent, `connect.ts` (mailbox sign-in callback). |
| `src/server/` | Bun + SQLite server for Docker/VPS (`egress.ts`: public addresses only). |
| `migrations/` | `0000_init.sql` (better-auth part: `bun run schema:auth`), then files that only add. |
| `src/testing/` | In-memory D1, fake JMAP and token servers, MCP client, GreenMail, files. |

## Who is who

- **Person**: owns mailboxes, agents and grants.
- **Mailbox**: one mail account, connected with an app password or a provider sign-in (XOAUTH2), sealed (AES-256-GCM) to its id (`src/core/crypto.ts`), opened only for a call.
- **Agent inbox**: a `mailbox` row with `via_id`, landing in a connected mailbox (`src/gate/`).
- **Agent**: an MCP client. Signs in through OAuth and the consent page, or with a key (`mvk_...`, a SHA-256 hash).
- **Grant**: what one agent may do in one mailbox: a level, rules, an optional end time.
- **Manager**: an MCP client for the panel, not mail, with a browser-made key (`mvm_...`, a SHA-256 hash) that looks or manages. No grant.

## The permission model

| Level | Opens |
|---|---|
| `codes` | `get_code` only: sign-in codes and confirm links, never a mail's text. |
| `read` | Search and read. |
| `draft` | Read, write drafts, sort mail. Nothing leaves the mailbox. |
| `ask` | Also send, after the person's yes to each mail. |
| `full` | Also send without asking, inside the send rules. |

Rules narrow a grant (`RULES`, `src/grants/rules.ts`): folders, senders (`from`), recipients (`to`), recent `days`, sign-in mail (`codes`), moving to `trash` or `junk`, send rules (recipients, answers only, From, 24-hour cap).

How rules are enforced:

1. `tools/list` names only tools a live grant opens.
2. Every search carries the rules as a filter; every mail read back is checked again (`readable`, `src/tools/view.ts`).
3. A sender rule counts only when `Authentication-Results` under the mailbox's own server name says DMARC passed (`src/mail/verified.ts`).
4. Sign-in codes, password resets and security alerts stay hidden unless opened (best-effort scan).
5. `send_mail` sends only drafts the same agent wrote (`draft`), re-read and re-checked at send time, each taking a day slot (`send_slot`).
6. Under `ask`, the send waits in `ask`; a yes moves `waiting -> running` atomically: a double click sends once.
7. The person can pause all agents at once (`setting.paused_at`); a yes to a send waits too.
8. A grant whose rules do not fit, or an owner off `SIGN_IN_ALLOW`, opens nothing (`grantedMailboxes`).

## Tasks and events

- **Task**: a waiting send for hosts with MCP tasks (`ask` id; `tasks/cancel` withdraws it).
- **Event**: new mail in a folder, as ids behind the reading gate and `readable`. `mail.received` is polled (sealed cursors). `mail.received.webhook` posts to an https URL by the minute cron, re-checking the grant (`watch.ts`), for an hour unless renewed.

## Mail text and prompt injection

Mail text is treated as hostile:

- HTML becomes plain text without scripts, styles, pictures and hidden elements (`src/text/clean.ts`, `hidden.ts`); color- or stylesheet-hidden text is not caught.
- Zero-width and direction characters and Unicode tags are removed. Names, addresses, subjects and file names pass `lineOf`.
- Every body sits inside a per-answer random fence (`src/text/fence.ts`), marked as data.
- Draft HTML from agent Markdown escapes raw HTML and turns images into text (`src/text/markdown.ts`): no tracking pixels.
- PDF text and invite descriptions are fenced, invite fields pass `lineOf`, pictures are never decoded. Invisible PDF text and words in pictures are not caught.
- Other files download as an opaque type via a 10-minute sealed link, checked at each use against grant and mail (`src/mail/files.ts`).

This cannot make `full` safe; levels and send rules bound the harm.

## Where the password goes

Discovery probes JMAP anonymously, then SRV, MX, autoconfig and usual hostnames. The person types or approves one exact result. Each login is bound to one HTTPS origin or one IMAP/SMTP pair with ports. IMAP uses TLS on 993; SMTP TLS on 465 or STARTTLS on 587, and must sign in.

A provider sign-in (`src/mailboxes/oauth/`) sends the access token only to its fixed IMAP and SMTP hosts, the refresh token and client secret only to its token address (`places.ts`). Its start is a sealed 10-minute cookie. Refreshes compare and swap the bundle; a reconnect mark needs the bundle used and `auth_revision`; drafts count only under the current one.

Sender rules need a trusted authserv-id for the login host. `TRUSTED_AUTHSERV_IDS=imap.example.org=mx.example.org` adds pairs, only for receivers that strip inbound headers claiming it (RFC 8601 5). Exchange Online has none (`docs/mailbox-sign-in.md`).

## What is kept

| Table | Holds |
|---|---|
| `mailbox` | Address, server URLs, username, sealed app password or token bundle, `auth_revision`; an inbox's landing and folder. |
| `gate_delivery` | Inbox delivery claims (HMAC, state, mail id). Two days. |
| `grant` | Agent, mailbox, level, rules, end time, revision. |
| `agent_key` | Key agents: key hash. |
| `manager` | Managers: name, key hash, permissions, end time. |
| `draft` | Which agent wrote which draft (ids only). |
| `ask` | Waiting and answered sends (ids and state only). |
| `send_slot` | Each send of the last day (ids and state only). |
| `hook`, `watch`, `hook_retry` | Webhooks (sealed URL and secret), folder cursors, retry mail ids. |
| `activity` | Each call and event: agent, mailbox, tool, outcome, mail ids/counts, refusal words, shield counts. 30 days. |
| `setting` | Pause switch. |
| `telegram_*` | Chat id and switches, link hash, message ids. |
| `usage_day`, `attempt`, `call_limit` | Daily/hourly counters, per-person call overrides. |
| `session` | Sessions. No IP address, no browser. |

## Cost guard

Calls are counted per person and globally (`src/guards/quota.ts`), stopping past either limit until the next UTC day. The daily cron prunes (`src/guards/sweep.ts`); the minute cron delivers webhooks.

## Deploying

`wrangler.jsonc` describes any copy: no account, no database id, empty `vars`. What a copy is told about itself:

- `vars`: `PUBLIC_URL` (its address, never read from a request), `CONTACT_EMAIL`, `MAIL_FROM`, `SMTP_HOST`, `OPERATOR`; `PDF_TEXT=off`: PDFs as links (Workers Free).
- Worker secrets: `TOKEN_KEY`, `AUTH_SECRET`, `SIGN_IN_ALLOW` (unset: nobody signs in), `SMTP_PASSWORD`, `TELEGRAM_BOT_TOKEN`, sign-in client values, and mailbox sign-in ones (`docs/mailbox-sign-in.md`).

Without valid `PUBLIC_URL`, `TOKEN_KEY`, `AUTH_SECRET` the build stops (`scripts/pages.ts`) or the Worker answers 503.

- **A copy (Cloudflare)**: the Deploy to Cloudflare button (or `bun run setup`) sets `vars` and secrets, creates D1, deploys; `bun run upgrade` upgrades. The deploy workflow runs only in the hosted repository.
- **A copy (Docker/VPS)**: `Dockerfile` and `docker-compose.yml` run `src/server/` over SQLite (`/data`).
- **Discovery**: `server.json` (MCP Registry), `/llms.txt`, `/robots.txt`, `/sitemap.xml`.
- **The hosted service**: `.github/workflows/deploy.yml` on a push to `main`. `scripts/hosted.ts` fills `wrangler.jsonc` from Actions variables and secrets. Builds end before the Cloudflare token. Then `scripts/smoke.ts` checks the live service. `METRICS_DATASET` binds anonymous counts (`src/core/metrics.ts`); a copy has none.
