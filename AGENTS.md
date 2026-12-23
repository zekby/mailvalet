# Mailvalet

MCP server (hosted at https://mailvalet.app): sign-in by mailed code or a Google or GitHub account, 8 MCP tools over a person's own mailbox on JMAP, or on IMAP and SMTP (`src/tools/registry.ts`), per-agent and per-mailbox grants with levels and rules (`src/grants/rules.ts`). Cloudflare Worker (Hono, D1 `mailvalet`, better-auth). Panel app: `web/` (React, Vite, shadcn).

Start: `ARCHITECTURE.md`.

## Rules

- Scripts: `bun` (`bun.lock`, `web/bun.lock`). Local dev: `bun run dev`, `bun run dev:web`. Formatting: `.editorconfig` (tabs in `src/`, `scripts/`, `ui/`; 2 spaces in `web/`).
- Checks run in CI (`.github/workflows/ci.yml`, with a GreenMail container for `src/imap/`): `bun run check` (`test`, `build:ui`, `build:pages`, `build:web`, `typecheck`).
- Push to `main` deploys the hosted service (`.github/workflows/deploy.yml`). Never deploy by hand.
- This repo is public and holds nothing of the hosted service: its account, D1 id, addresses, DSN and operator name are Actions variables and secrets (`scripts/hosted.ts`), its domain and Worker secrets are set in Cloudflare. No secret, private name or internal account note in a file, commit message, issue or pull request.
- A copy deploys with the Deploy to Cloudflare button (README), `bun run setup`, or Docker (`Dockerfile`, `src/server/`). `wrangler.jsonc`: no `account_id`, no `database_id`, `preview_urls` false. Metadata: `server.json` (MCP Registry) and `/llms.txt`.
- `PUBLIC_URL` is set by whoever deploys, never read from a request. A copy without it, `TOKEN_KEY` or `AUTH_SECRET` answers 503 (`src/core/setup.ts`). Unset `SIGN_IN_ALLOW`: nobody signs in. A key or secret is a Worker secret, never a D1 row.
- No mail text, subject or address in D1, logs or the activity record: ids and counts only.
- Every tool call passes `called()` (`src/mcp/call.ts`) and the grant gate. A new tool sets `need` and joins `TOOLS`.
- A manager's tool passes `managed()` (`src/manage/call.ts`), sets `kind` and joins `MANAGE_TOOLS`. What no manager's tool does: `src/manage/README.md`.
- A tool's answer fits its `output` shape. Answer names, states and rules for a change: `src/tools/README.md`, `src/tools/states.ts`.
- An event passes the reading gate (`readableBox` in `src/events/model.ts`) and `readable()` for each mail, and tells ids only. A webhook record is sealed (`src/events/hooks.ts`).
- MCP Events and Tasks use the SDK extensions `@modelcontextprotocol/server/ext/events` and `@modelcontextprotocol/server/ext/tasks`.
- Mail text an agent gets goes through `src/text/clean.ts` and the fence (`src/text/fence.ts`); a sender's name, an address, a subject and a file name go through `lineOf`.
- What a call kept from the agent is counted in `ctx.shield` (`src/core/shield.ts`) for the record: counts only, never in an answer or an event.
- A mailbox password goes only to the mail server found at connect time: the JMAP origin (`src/jmap/client.ts`), or the IMAP and SMTP hosts over TLS (`src/imap/session.ts`, `src/imap/smtp.ts`). A provider sign-in's tokens go only to the fixed hosts of `src/mailboxes/oauth/places.ts`.
- A new D1 migration takes the next free number and only adds.
- Agent inboxes (`src/gate/README.md`): every read of one passes `gateView` (`src/gate/view.ts`) and `heldInInbox` (`src/gate/scope.ts`); a mail counts only with the gate's stamp; the gate records ids only.
- A door (`src/gate/doors/`) proves its caller and delivers only to domains of its provider (`opens`, `src/gate/inbound.ts`). A domain's relay secret only signs; a Resend key goes only to `RESEND_API`; an SMTP password only to the exact host typed, over TLS. All sealed to the domain's id (`src/domains/config.ts`), never answered after setup.
- A Cloudflare setup token (`src/domains/cloudflare-setup.ts`) goes only to `CLOUDFLARE_API` within its one setup request: never in D1, a log, Sentry, an answer or browser storage (panel React state only, cleared when done).
- A mailbox read goes through `mailbox_seen`. A password or token opens, refreshes and is marked for reconnecting on `serverId`; grants, drafts, asks, activity and events name `id`.
- Panel contract: the route types `PanelApi` (`src/panel/api.ts`, read by `hc` in `web/src/lib/api.ts`), names in `src/panel/types.ts`. Panel look: shadcn tokens in `ui/tokens.css`.
- Every send passes `checkSend` (`src/mail/sending.ts`), then takes its slot and the people it reaches in one batch (`takeSlot`, `src/mail/slots.ts`). Whom outreach reached is in D1 as MACs only (`src/mail/outreach.ts`).
- File an agent reads < 10 KB.
- Docs, comments, commits: English.
- No em dash anywhere. No AI attribution.
- Public pages name no person and no other product of the operator; only /privacy and /terms name the operator (`OPERATOR`). Mail providers and MCP clients Mailvalet works with may be named. They load nothing from another site (CSP `img-src 'self' data:`) and count nothing in the browser.
- A Telegram message names agents and mailboxes and tells counts; a draft only after Show draft with Approve on, and a yes only after that (`src/telegram/README.md`).
- Usage counts: `count()` (`src/core/metrics.ts`) with names from its fixed lists only; bound only by the hosted deploy (`METRICS_DATASET`, `scripts/hosted.ts`). /privacy says so when bound.
