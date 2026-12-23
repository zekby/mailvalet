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
| `src/core/` | Env and `env-keys.ts`, `setup.ts`, crypto, bounds, logs, `shield.ts`, `metrics.ts`, DoH `dns.ts`. |
| `src/auth/` | better-auth, `SIGN_IN_ALLOW` (`allow.ts`), sessions, account pause and delete, agent keys. |
| `src/guards/` | Abuse `limits.ts`, `attempts.ts`, daily call `quota.ts`, daily `sweep.ts`. |
| `src/mcp/` | `POST /mcp`, the server, the call gate (`call.ts`), MCP Tasks, activity. |
| `src/tools/` | The 8 tools (`README.md`: answer names). `kit.ts` is the contract. |
| `src/manage/` | `POST /mcp/manage`: a manager's 11 tools (`README.md`). No mail tool. |
| `src/grants/` | Permission `rules.ts`, `outreach.ts` limits (pure), D1 `store.ts` (the last grant gone ends an OAuth agent's sign-in). |
| `src/mail/` | Neutral `server.ts` and `model.ts`, DMARC `verified.ts`, DKIM `dkim.ts`, sending, drafts, day slots, file links. |
| `src/jmap/` | Mail server over JMAP. |
| `src/imap/` | Mail server over IMAP and SMTP, loaded when needed. Mail id: folder, UIDVALIDITY, UID (`ids.ts`). |
| `src/mailboxes/` | Discovery, connecting, provider sign-in `oauth/`, hosts, `store.ts`, `open.ts`, `reconnect.ts`. |
| `src/asks/` | Sends waiting for a yes (`store.ts`, `run.ts`, `tasks.ts`), draft edits (`edit.ts`). |
| `src/events/` | MCP Events: polled `received.ts`, webhooks (`hooks.ts`, `watch.ts`). |
| `src/gate/` | Agent inboxes (`README.md`): doors in, carriers out. |
| `src/domains/` | Own (proven in DNS) and shared inbox domains, their providers and carriers (`README.md`). |
| `deploy/cloudflare-email-relay/` | A person's own relay Worker; built into `src/domains/relay-script.gen.ts` (`scripts/relay.ts`) for one-click setup. |
| `src/telegram/`, `src/notifications/` | Telegram (`README.md`); mail and webhook notices. |
| `src/files/` | `get_attachment` readers, loaded on use: PDF (`unpdf`), image headers, invites (`ical.js`). |
| `src/text/` | Cleaning, the fence, sign-in codes, draft Markdown. |
| `src/panel/` | Panel API (`api.ts`, `types.ts`), `routes/`, D1 `queries/`. The app is `web/`. |
| `src/pages/` | Static pages (`scripts/pages.ts`), sign-in, consent, `connect.ts` (mailbox sign-in callback). |
| `src/server/` | Bun + SQLite server for Docker/VPS (`egress.ts`: public addresses only). |
| `migrations/` | `0000_init.sql` (better-auth part: `bun run schema:auth`), then files that only add. |
| `src/testing/` | In-memory D1, fakes (JMAP, token, Resend, Cloudflare, files, gate), MCP client, GreenMail. |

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
3. A sender rule counts only a DMARC pass: `Authentication-Results` under a trusted authserv-id (`src/mail/verified.ts`), else Mailvalet's own DKIM and DMARC check: up to 1 MiB, 10 mails a call (`src/mail/sender-check.ts`).
4. Sign-in codes, password resets and security alerts stay hidden unless opened (best-effort scan).
5. `send_mail` sends only drafts the same agent wrote (`draft`), re-read and re-checked at send time, each taking a day slot (`send_slot`).
6. Under `ask`, a send waits; a yes moves `waiting -> running` atomically, so it sends once.
7. Outreach (mail to someone not in a received mail it answers) is held to the mailbox's limits, shared by its agents, as the slot is taken.
8. The person can pause all agents at once (`setting.paused_at`); a yes to a send waits too.
9. A grant whose rules do not fit, or an owner off `SIGN_IN_ALLOW`, opens nothing (`grantedMailboxes`).

## Tasks and events

- **Task**: a waiting send for hosts with MCP tasks (`ask` id; `tasks/cancel` withdraws it).
- **Event**: new mail in a folder, as ids behind the reading gate and `readable`. `mail.received` is polled (sealed cursors); `mail.received.webhook` posts by the minute cron, re-checking the grant (`watch.ts`), for an hour unless renewed. Each lists what it can check (`room.ts`).

## Mail text and prompt injection

Mail text is treated as hostile:

- HTML becomes plain text without scripts, styles, pictures, hidden elements (`src/text/clean.ts`, `hidden.ts`); color-hidden text stays.
- Zero-width and direction characters and Unicode tags are removed; names, addresses, subjects, file names pass `lineOf`.
- Every body sits inside a per-answer random fence (`src/text/fence.ts`), marked as data.
- Draft HTML from agent Markdown escapes raw HTML; images become text (`src/text/markdown.ts`).
- PDF text and invites are fenced, pictures never decoded; other files are opaque downloads by a 10-minute sealed link, checked at each use (`src/mail/files.ts`).

This cannot make `full` safe; levels and send rules bound the harm.

## Where the password goes

Discovery probes JMAP anonymously, then SRV, MX, autoconfig and usual hostnames; the person approves one result: one HTTPS origin or one IMAP/SMTP pair with ports. IMAP: TLS on 993; SMTP: TLS on 465 or STARTTLS on 587, signed in.

A provider sign-in (`src/mailboxes/oauth/`) sends the access token only to its fixed IMAP and SMTP hosts, the refresh token and client secret only to its token address (`places.ts`); refreshes compare and swap.

A domain's relay secret only signs; its Resend key and SMTP password go only to Resend and the exact host typed (TLS), sealed to its id. A Cloudflare setup token goes only to `api.cloudflare.com` in its one request, never kept.

## What is kept

| Table | Holds |
|---|---|
| `mailbox` | Address, server URLs, username, sealed app password or token bundle, `auth_revision`; an inbox's landing and folder. |
| `gate_delivery` | Inbox delivery claims (HMAC, state, mail id). Two days. |
| `inbox_domain`, `domain_claim`, `domain_operation`, `inbox_binding`, `inbox_reservation` | Domains (sealed provider and carrier), proofs, checks, inbox bindings and pause, retired shared addresses (HMAC). |
| `grant` | Agent, mailbox, level, rules, end time, revision. |
| `agent_key`, `manager` | Key hashes; a manager's name, permissions, end time. |
| `draft`, `ask`, `ask_alias`, `send_slot` | Drafts by agent, sends and their earlier draft ids, the last day's sends: ids and state only. |
| `outreach` | Whom outreach reached, as HMACs. 90 days. |
| `hook`, `watch`, `hook_retry` | Webhooks (sealed), folder cursors, retry mail ids. |
| `activity` | Each call and event: agent, mailbox, tool, outcome, mail ids/counts, refusal words, shield counts. 30 days. |
| `setting`, `notify_setting` | Pause, notices (sealed webhook). |
| `telegram_*` | Chat id and switches, link hash, message ids. |
| `usage_day`, `attempt`, `call_limit` | Daily/hourly counters, per-person call overrides. |
| `session` | Sessions. No IP address, no browser. |

## Cost guard

Calls are counted per person and globally (`quota.ts`) and stop past either limit until the next UTC day. The daily cron prunes (`sweep.ts`) and rechecks domains.

## Deploying

`wrangler.jsonc` describes any copy: no account, no database id, empty `vars`. Each key of `Env` is a var, a secret or a binding in `src/core/env-keys.ts` (`/docs#settings`, `/llms.txt`); `src/core/env-parity.test.ts` holds every deploy to it. Without valid `PUBLIC_URL` (never read from a request), `TOKEN_KEY`, `AUTH_SECRET` the build stops or the Worker answers 503; unset `SIGN_IN_ALLOW`: nobody signs in.

- **A copy (Cloudflare)**: the Deploy to Cloudflare button (or `bun run setup`) sets `vars` and secrets, creates D1, deploys; `bun run upgrade` upgrades.
- **A copy (Docker/VPS)**: `Dockerfile` and `docker-compose.yml` run `src/server/` over SQLite (`/data`); vars and secrets are lines of `.env`.
- **Discovery**: `server.json` (MCP Registry), `/llms.txt`, `/robots.txt`, `/sitemap.xml`.
- **The hosted service**: `.github/workflows/deploy.yml` on a push to `main`; `scripts/hosted.ts` fills `wrangler.jsonc` from Actions variables and secrets (each var checked, no value printed), builds end before the Cloudflare token, `scripts/smoke.ts` checks the live service. `METRICS_DATASET` binds anonymous counts (`src/core/metrics.ts`); a copy has none.
