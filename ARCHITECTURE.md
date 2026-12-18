# Architecture

One Cloudflare Worker and one D1 database between AI agents (MCP clients) and a person's own mail server: JMAP (RFC 8620, 8621), or IMAP and SMTP.

```
agent (MCP client) --HTTPS /mcp--> Worker --JMAP, or IMAP and SMTP over TLS--> the person's mail server
person (browser)   --/panel------> Worker --D1: who may reach which mailbox, and what each agent did
person (Telegram)  --/telegram/webhook--> Worker --Bot API--> the person's chat
sender --SMTP--> Email Routing, a relay, Resend or an MTA --a door--> gate --> a connected mailbox's folder (agent inboxes)
```

No mail is stored: every read and write goes to the mail server in the call.

## Parts

| Path | What it does |
|---|---|
| `src/index.ts` | Routes: sign-in, `/consent`, `/panel`, `/api/panel`, `/api/inbound`, `/mcp`, `/mcp/manage`, `/file/:token`; `email` handler. |
| `src/core/` | Env, `setup.ts` (503 until set up), crypto, bounds, logs, `shield.ts`, `metrics.ts`, DoH `dns.ts`. |
| `src/auth/` | better-auth, `SIGN_IN_ALLOW` (`allow.ts`), sessions, account pause and delete, `mvk_` agent keys. |
| `src/guards/` | Abuse `limits.ts`, `attempts.ts`, daily call `quota.ts`, daily `sweep.ts`. |
| `src/mcp/` | `POST /mcp`, the server, the call gate (`call.ts`), MCP Tasks, activity. |
| `src/tools/` | The 8 tools (`README.md`: answer names). `kit.ts` is the contract; `view.ts` checks every read against the grant. |
| `src/manage/` | `POST /mcp/manage`: a manager's 11 tools (`README.md`). No mail tool. |
| `src/grants/` | Permission `rules.ts` (pure) and D1 `store.ts` (the last grant gone ends an OAuth agent's sign-in). |
| `src/mail/` | Neutral `server.ts`, `model.ts`, DMARC `verified.ts`, DKIM `dkim.ts`, `send.ts`, `drafts.ts`, `sending.ts`, `slots.ts`, `files.ts`. |
| `src/jmap/` | Mail server over JMAP. |
| `src/imap/` | Mail server over IMAP and SMTP, loaded when needed. Mail id: folder, UIDVALIDITY, UID (`ids.ts`). |
| `src/mailboxes/` | Discovery, connecting, provider sign-in `oauth/`, hosts, `store.ts`, `reconnect.ts`. |
| `src/asks/` | Sends waiting for a yes (`store.ts`, `run.ts`, `tasks.ts`). |
| `src/events/` | MCP Events: polled `received.ts`, webhooks (`hooks.ts`, `watch.ts`). |
| `src/gate/` | Agent inboxes (`README.md`): doors in, carriers out. |
| `src/domains/` | Own (proven in DNS) and shared inbox domains, their providers and carriers (`README.md`). |
| `deploy/cloudflare-email-relay/` | A person's own relay Worker for a `relay` domain. |
| `src/telegram/`, `src/notifications/` | Telegram (`README.md`); mail and webhook notices. |
| `src/files/` | `get_attachment` readers, loaded on use: PDF (`unpdf`), image headers, invites (`ical.js`). |
| `src/text/` | Cleaning, the fence, sign-in codes, draft Markdown. |
| `src/panel/` | Panel API (`api.ts`, `types.ts`), `routes/`, D1 `queries/`. The app is `web/`. |
| `src/pages/` | Static pages (`scripts/pages.ts`), sign-in, consent, `connect.ts` (mailbox sign-in callback). |
| `src/server/` | Bun + SQLite server for Docker/VPS (`egress.ts`: public addresses only). |
| `migrations/` | `0000_init.sql` (better-auth part: `bun run schema:auth`), then files that only add. |
| `src/testing/` | In-memory D1, fake JMAP, token and Resend servers, MCP client, GreenMail, files, gate. |

## Who is who

- **Person**: owns mailboxes, agents and grants.
- **Mailbox**: one mail account, connected with an app password or a provider sign-in (XOAUTH2), sealed (AES-256-GCM) to its id, opened only for a call.
- **Agent inbox**: a `mailbox` row with `via_id`, landing in a connected mailbox, on an own or shared domain (`src/gate/`).
- **Agent**: an MCP client. Signs in through OAuth and the consent page, or with a key (`mvk_...`, hashed).
- **Grant**: what one agent may do in one mailbox: a level, rules, an optional end time.
- **Manager**: an MCP client for the panel, not mail, with a browser-made key (`mvm_...`, hashed) that looks or manages. No grant.

## The permission model

| Level | Opens |
|---|---|
| `codes` | `get_code` only: sign-in codes and confirm links, never a mail's text. |
| `read` | Search and read. |
| `draft` | Read, write drafts, sort mail. Nothing leaves the mailbox. |
| `ask` | Also send, after the person's yes to each mail. |
| `full` | Also send without asking, inside the send rules. |

Rules narrow a grant (`RULES`, `src/grants/rules.ts`): folders, senders, recipients, recent `days`, sign-in mail, `trash` or `junk` moves, send rules (recipients, answers only, From, 24-hour cap).

How rules are enforced:

1. `tools/list` names only tools a live grant opens.
2. Every search carries the rules as a filter; every mail read back is checked again (`readable`, `src/tools/view.ts`).
3. A sender rule counts only when `Authentication-Results` under the mailbox's own server name says DMARC passed (`src/mail/verified.ts`).
4. Sign-in codes, password resets and security alerts stay hidden unless opened (best-effort scan).
5. `send_mail` sends only drafts the same agent wrote (`draft`), re-read and re-checked at send time, each taking a day slot (`send_slot`).
6. Under `ask`, a send waits; a yes moves `waiting -> running` atomically, so it sends once.
7. The person can pause all agents at once (`setting.paused_at`); a yes to a send waits too.
8. A grant whose rules do not fit, or an owner off `SIGN_IN_ALLOW`, opens nothing (`grantedMailboxes`).

## Tasks and events

- **Task**: a waiting send for hosts with MCP tasks (`ask` id; `tasks/cancel` withdraws it).
- **Event**: new mail in a folder, as ids behind the reading gate and `readable`. `mail.received` is polled (sealed cursors); `mail.received.webhook` posts by the minute cron, re-checking the grant (`watch.ts`), for an hour unless renewed.

## Mail text and prompt injection

Mail text is treated as hostile:

- HTML becomes plain text without scripts, styles, pictures and hidden elements (`src/text/clean.ts`, `hidden.ts`); color-hidden text is not caught.
- Zero-width and direction characters and Unicode tags are removed; names, addresses, subjects, file names pass `lineOf`.
- Every body sits inside a per-answer random fence (`src/text/fence.ts`), marked as data.
- Draft HTML from agent Markdown escapes raw HTML; images become text (`src/text/markdown.ts`).
- PDF text and invites are fenced, pictures never decoded; other files download as an opaque type via a 10-minute sealed link, checked at each use (`src/mail/files.ts`).

This cannot make `full` safe; levels and send rules bound the harm.

## Where the password goes

Discovery probes JMAP anonymously, then SRV, MX, autoconfig and usual hostnames; the person approves one result, bound to one HTTPS origin or one IMAP/SMTP pair with ports. IMAP: TLS on 993; SMTP: TLS on 465 or STARTTLS on 587, signed in.

A provider sign-in (`src/mailboxes/oauth/`) sends the access token only to its fixed IMAP and SMTP hosts, the refresh token and client secret only to its token address (`places.ts`); refreshes compare and swap.

Sender rules need a trusted authserv-id for the login host; `TRUSTED_AUTHSERV_IDS` adds pairs, only for receivers that strip inbound headers claiming it (RFC 8601 5, `docs/mailbox-sign-in.md`).

A domain's relay secret only signs; its Resend key and SMTP password go only to Resend and the host typed (TLS), sealed to its id.

## What is kept

| Table | Holds |
|---|---|
| `mailbox` | Address, server URLs, username, sealed app password or token bundle, `auth_revision`; an inbox's landing and folder. |
| `gate_delivery` | Inbox delivery claims (HMAC, state, mail id). Two days. |
| `inbox_domain`, `domain_claim`, `domain_operation`, `inbox_binding`, `inbox_reservation` | Inbox domains with sealed provider and carrier settings, DNS proofs, checks, each inbox's domain and pause, retired shared addresses (HMAC). |
| `grant` | Agent, mailbox, level, rules, end time, revision. |
| `agent_key` | Key agents: key hash. |
| `manager` | Managers: name, key hash, permissions, end time. |
| `draft` | Which agent wrote which draft (ids only). |
| `ask` | Waiting and answered sends (ids and state only). |
| `send_slot` | Each send of the last day (ids and state only). |
| `hook`, `watch`, `hook_retry` | Webhooks (sealed), folder cursors, retry mail ids. |
| `activity` | Each call and event: agent, mailbox, tool, outcome, mail ids/counts, refusal words, shield counts. 30 days. |
| `setting`, `notify_setting` | Pause, notices (sealed webhook). |
| `telegram_*` | Chat id and switches, link hash, message ids. |
| `usage_day`, `attempt`, `call_limit` | Daily/hourly counters, per-person call overrides. |
| `session` | Sessions. No IP address, no browser. |

## Cost guard

Calls are counted per person and globally (`src/guards/quota.ts`), stopping past either limit until the next UTC day. The daily cron prunes (`src/guards/sweep.ts`) and rechecks domains; the minute cron delivers webhooks.

## Deploying

`wrangler.jsonc` describes any copy: no account, no database id, empty `vars`. What a copy is told about itself:

- `vars`: `PUBLIC_URL` (its address, never read from a request), `CONTACT_EMAIL`, `MAIL_FROM`, `SMTP_HOST`, `OPERATOR`; `PDF_TEXT=off`: PDFs as links (Workers Free); `INBOX_DOMAINS`, `INBOX_PROVISIONING`, `INBOX_SENDING`, `INBOX_MX`.
- Worker secrets: `TOKEN_KEY`, `AUTH_SECRET`, `SIGN_IN_ALLOW` (unset: nobody signs in), `SMTP_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `GATE_HOOK_KEY`, sign-in client values, and mailbox sign-in ones (`docs/mailbox-sign-in.md`).

Without valid `PUBLIC_URL`, `TOKEN_KEY`, `AUTH_SECRET` the build stops (`scripts/pages.ts`) or the Worker answers 503.

- **A copy (Cloudflare)**: the Deploy to Cloudflare button (or `bun run setup`) sets `vars` and secrets, creates D1, deploys; `bun run upgrade` upgrades.
- **A copy (Docker/VPS)**: `Dockerfile` and `docker-compose.yml` run `src/server/` over SQLite (`/data`).
- **Discovery**: `server.json` (MCP Registry), `/llms.txt`, `/robots.txt`, `/sitemap.xml`.
- **The hosted service**: `.github/workflows/deploy.yml` on a push to `main`; `scripts/hosted.ts` fills `wrangler.jsonc` from Actions variables and secrets, builds end before the Cloudflare token, `scripts/smoke.ts` checks the live service. `METRICS_DATASET` binds anonymous counts (`src/core/metrics.ts`); a copy has none.
