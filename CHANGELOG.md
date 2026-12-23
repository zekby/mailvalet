# Changelog

All notable changes to Mailvalet. Upgrade a self-hosted copy with `bun run upgrade`.

## Unreleased

- Outreach limits (`src/grants/outreach.ts`): a mailbox or agent inbox can limit mail to people who are not in a received mail it answers, for all its agents together: people in 24 hours and in one hour, people on one mail, days before the same address or domain again, and links. A grant can hold its agent to less (`send.outreachPerDay`). Checked in the same database step as the send, after a yes too; answers never count. Who was reached is kept as keyed hashes only, 90 days, and only while a limit counts past sends. Panel API: `PUT /mailboxes/:id/outreach`. `list_mailboxes` and a manager's `list_connected_mailboxes` tell the limits; only the panel changes a mailbox's. Migration `0007_outreach.sql`.
- Set up with Cloudflare (`POST /domains/:id/cloudflare`): a one-time Cloudflare token sets up a `relay` domain in one go (its own Worker, Email Routing, the catch-all and the records) or writes a domain's records into its zone. Every check runs first; a foreign MX stops it, a catch-all in use is replaced only when confirmed. The token goes only to the Cloudflare API and is never kept. The panel suggests the way in that fits a domain by its name servers and MX.
- Connect Microsoft 365, Outlook.com and Gmail mailboxes by signing in at the provider (OAuth 2.0, XOAUTH2 over IMAP and SMTP), off until a copy sets the provider's client (`docs/mailbox-sign-in.md`). Reconnecting by sign-in keeps the mailbox and its grants, whatever login it had. Where a server's results are not trusted (Microsoft and others), a sender rule counts mail whose DKIM and DMARC Mailvalet checks itself (up to 1 MiB, 10 a call); events and retries past that wait, a search goes on by `next_offset`. Entra consent and organization errors are named. Migration `0001_mailbox_oauth.sql`.
- SMTP checks and sends always sign in, even with no AUTH in the greeting.
- Shield: each call's record counts, by kind, the mails a grant kept back (sign-in mail, Mailvalet's own, unverified senders), the text taken out (hidden text, invisible, direction and tag characters, draft pictures) and why a call was refused. Counts only, kept with the record for 30 days. The panel's Overview shows them, and Activity filters by them. A manager's `list_activity` tells none of them.
- Agent inboxes (`src/gate/`): an address of its own for agents. The gate checks DMARC and the person's sender rule, stamps each mail (HMAC over headers and body) and writes it into a folder of a connected mailbox; agents read only stamped mail there and send as the inbox (`MAIL_OUT`).
- A grant editor preset narrows a mailbox grant to one alias (recipient and From rules), not an inbox.
- Event cursors given to agents are sealed with `TOKEN_KEY`.
- Migration `0002_addresses.sql`: `mailbox.via_id`, `folder_id`, `accept`, the `mailbox_seen` view and `gate_delivery`.
- Telegram (`src/telegram/`): link a chat from Settings (one-use link or QR code). Sends waiting are told by agent and mailbox name; Decline works at once; Approve is off until turned on after a recent sign-in, then Show draft reads the draft and Send it counts from that message for 10 minutes. `/status`, `/waiting`, `/pause`, `/resume`, `/lock`, `/stop`; alerts for a mailbox to connect again, a new browser sign-in, a manager's change. One new secret, `TELEGRAM_BOT_TOKEN` (`bun run telegram`). Migration `0003_telegram.sql`.
- Inbox domains (`src/domains/`): a person proves a domain with a `_mailvalet` TXT record over DNS over HTTPS. A proof gone for 3 days lapses it; a second person takes it only once the first person's record is gone. `INBOX_DOMAINS` (optional) shares domains with everyone on the copy: 5 inboxes a person, reserved local parts, a removed address never given again, answers only to a mail's verified sender, one recipient a mail and 20 a day. `GATE_DOMAINS` is gone; an inbox without a binding holds nothing, so make inboxes made under it again.
- Agent inboxes can be paused (mail turned away, nothing sent) and moved to another landing mailbox. Inbound mail is also capped an hour per person (5000) and per domain (10000); an own domain's mail goes to at most 10 recipients. `INBOX_PROVISIONING=off` and `INBOX_SENDING=off` stop new domains and inboxes, and inbox sending.
- Panel API: `/domains` (list, add, read, check, remove); `/inboxes` changes take a pause and a landing mailbox.
- Grant rule `send.senderOnly`: answers only to the verified sender of the answered mail.
- CI bundles mailauth, resend, standardwebhooks and papaparse as a Worker and runs them in workerd (`scripts/compat/check.ts`).
- Migration `0004_domains.sql`: `inbox_domain`, `domain_claim`, `inbox_binding`, `inbox_reservation`, `domain_operation`.
- Own domains start with no way in (`none`) and choose how mail comes in, at no cost to the operator: `relay` (the person's own Cloudflare account through the relay Worker, `deploy/cloudflare-email-relay/`, posts signed per domain), `resend` (their own Resend account, signed webhooks, each mail fetched again), `mta` (this copy's MTA through Stalwart-compatible MTA Hooks, with `INBOX_MX` and the secret `GATE_HOOK_KEY`), or `cloudflare` (this copy's Email Routing, only with `INBOX_COPY_ROUTING=on`). Each door delivers only to its own domains; HTTP doors check DKIM and DMARC.
- Own domains choose how their inboxes send: `MAIL_OUT`, the person's own SMTP login (465 or 587, only to the host typed; the form fills in Cloudflare Email Sending), or their Resend key. Only a login or key turned down stops the domain's sending, not a refused recipient or a 4xx at sign-in. Panel API: `PUT /domains/:id/provider`, `PUT` and `DELETE /domains/:id/sending`, `POST /domains/:id/sending/test`, `POST /domains/:id/connect` (Domain Connect and Resend's link). `apexConflict` tells when a domain's mail already goes elsewhere, with `agents.<domain>` to use instead.
- The daily cron checks proven domains again (200 a run), so a proof gone for 3 days lapses its domain without a visit to the panel; the person is told by mail.
- A domain on Resend is set up there only for what it is used for; each check asks Resend to verify it, keeps the records Resend asks for, and turns a Resend carrier ready once its SPF and DKIM records pass.
- The Docker and VPS server reads `INBOX_DOMAINS`, `INBOX_PROVISIONING`, `INBOX_SENDING`, `INBOX_MX` and `GATE_HOOK_KEY`.
- Migration `0005_domain_carriers.sql`: `inbox_domain.carrier`, `carrier_enc`.
- Panel: Mailboxes has two tabs, Connected and Agent inboxes (`?tab=`). Domains is its own section (`/panel/domains`): an Add domain page that suggests a subdomain, and a page per domain with its records and setup links, a check that says what it found, a test mail, a one-click subdomain and removal.
- Panel controls: an agent's page lists its live MCP webhooks by host and ends one. Settings lists the browsers signed in and signs out one or all others. Activity exports the filtered record as CSV (formulas escaped) or JSON Lines. A mailbox's menu checks its login and shows its folders. A waiting send's subject and text can be changed before the yes: a new draft with the same people, thread and files takes its place, and a draft shown in Telegram is put away.
- Notices: Settings turns each notice mail (waiting sends, a mailbox to connect again, a lapsed domain) on or off, and adds an HTTPS webhook signed as Standard Webhooks (secret shown once, sealed with its address) that is told event kinds and ids only.
- Migration `0006_panel_controls.sql`: `notify_setting`; `ask.revision`, `edit_lock`, `edit_until`; `ask_alias`; `telegram_message.shown_revision`.
- `src/core/env-keys.ts` names each key of `Env` as a var, secret or binding; `/docs#settings` and `/llms.txt` list them, and a test holds `wrangler.jsonc`, `.dev.vars.example`, the standalone server and the hosted deploy to it. The hosted deploy takes every var, an optional one checked when set and left out while blank. `MICROSOFT_MAIL_TENANT` is a var. The public pages tell of own-domain inboxes, the panel's controls and the sender check.

## 0.1.0

- Cloudflare Worker MCP server (Hono, D1, better-auth) with 8 scoped mail tools, 11 manager tools (`/mcp/manage`), MCP Tasks, and MCP Events (polled + minute webhooks).
- JMAP (RFC 8620/8621) and IMAP/SMTP over TLS support with DMARC-verified sender rules and zero mail storage.
- React + Vite + shadcn management panel (`web/`).
- One-click **Deploy to Cloudflare** button (`README.md`, landing page, `/docs#self-host`) with fail-closed setup checks (`src/core/setup.ts`).
- Standalone Bun + SQLite server (`src/server/`), `Dockerfile`, and `docker-compose.yml` for self-hosting without Cloudflare. It reaches public addresses only, and reads the visitor's address from `CLIENT_IP_HEADER` behind a proxy.
- Interactive terminal setup (`bun run setup`, which keeps existing keys unless `--rotate`) and upstream merge helper (`bun run upgrade`).
- One-click **Add to Cursor** and **Add to VS Code** MCP install links on `/docs` and in the panel.
- Browser-local `TOKEN_KEY` and `AUTH_SECRET` generator on `/docs#self-host`.
- Machine-readable `/llms.txt` and official MCP Registry `server.json`.
- GitHub Dependabot config and issue templates.
- Security:
  - Removing an address from `SIGN_IN_ALLOW` blocks its sessions and credentials until restored.
  - A mailbox login requires explicit server selection. The panel confirms one discovered destination at a time.
  - Sender rules require an exact trusted authserv-id for the login host. Operators can configure `TRUSTED_AUTHSERV_IDS`.
  - Agent key issuance is a separate permission for managers. To enable it, create a manager with that permission in the panel.
  - A file link, and a call that waits, read the grant again; any change to a grant ends its file links.
  - A grant whose stored rules do not fit opens nothing until it is saved again.
  - A grant's sends a day are taken as slots (`send_slot`), a yes is refused while agents are paused, and a yes needs the record of the draft.
  - `/mcp` and `/mcp/manage` answer only on the host of `PUBLIC_URL`, refuse another site's `Origin`, and read at most 1 MB after the key held. Reads from mail servers and look-ups are bounded.
  - A new key, a manager, a sign-in method, the `full` level and deleting the account need a sign-in from the last 15 minutes.
  - `search_mail` uses opaque strings for `offset` and `next_offset`. `list_mailboxes` omits counts when the grant can hide mail in a folder.
  - Answers are `Cache-Control: no-store`, invocation logs are off, and the deploy workflow builds before the Cloudflare token is in reach.
