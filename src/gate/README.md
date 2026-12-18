# Agent inboxes

An agent inbox is an address of its own for agents, such as `billing-bot@agents.example.com`, on a domain whose mail Cloudflare
Email Routing hands to this Worker. Its agents see only the mail the gate let in for that address, and send only as it.

Mailvalet stores no mail. An inbox's mail is written into a folder of one of the person's connected mailboxes (its landing
mailbox). A landing mailbox kept only for agents means Mailvalet holds no password of the person's own mail.

```
sender --SMTP--> Cloudflare MX --email()--> gate (receive.ts) --JMAP import / IMAP APPEND--> landing mailbox, the inbox's folder
                                             turned away at SMTP: unknown address, sender not taken, too large
                                             tried later (temporary failure): over the hour, landing mailbox down, being written
agent --/mcp--> called(), grant gate --> view.ts: the inbox's folder as its Inbox, only stamped mail readable
```

## Parts

| File | What it does |
|---|---|
| `receive.ts` | One inbound mail: find the inbox, check the owner and domain, size, DMARC and the sender rule, the landing mailbox, claim the delivery within the hour's count, stamp, write, record ids. |
| `stamp.ts` | The `X-Mailvalet-Gate` header: HMAC over inbox id, time, DMARC verdict, signed headers (decoded, NFC) and the body's SHA-256. |
| `view.ts` | The landing server as an inbox sees it. Every reader of an inbox goes through it (`withServer`, `src/mailboxes/store.ts`). |
| `scope.ts` | What a grant on an inbox opens: its folder only, its address only, `draft` at most without a carrier. |
| `carrier.ts` | Sending as the inbox through the `MAIL_OUT` binding: text, HTML, files and the answered mail's ids; not filed in Sent. |
| `domains.ts` | `GATE_DOMAINS`: which person may hold inboxes on which domain. |
| `accept.ts`, `address.ts`, `inboxes.ts` | Who may write to an inbox; its address and folder name; making, listing and removing one. |

An inbox is a `mailbox` row with `via_id` (`migrations/0002_addresses.sql`). `mailbox_seen` gives it the landing mailbox's login,
`auth` and `auth_revision`; `server_id` names the row whose sealed password or tokens open it, which a token refresh and a
reconnect mark write to. Grants, drafts, asks, activity and events name the inbox's own id. Moving the landing mailbox to another
login clears what named the old server for its inboxes too. Triggers keep `via_id` on a connected mailbox of the same person.

## What holds

- Only the gate writes mail an inbox's agents can read. A mail without a stamp that holds for the inbox, moved there by hand or by
  a filter, is in no answer (`outside` in `src/tools/view.ts`). The search keeps the server's places, so paging stays right.
- A stamp that came with a mail is taken out before the gate writes its own. A copied stamp fails on another inbox, other headers,
  or, when the mail is read whole, another body or file.
- A drafted mail is never stamped and needs no stamp: `send_mail`, a waiting send's yes and the panel's preview find drafts by id.
- DMARC counts only under Cloudflare's own `Authentication-Results` (`mx.cloudflare.net`) on top of the mail.
- `GATE_DOMAINS` gives each domain to one person by sign-in address. It is read on making an inbox, on each delivery and on each
  agent call, so a domain taken back closes its inboxes at once. One address is one inbox on the whole copy; `name+tag` is `name`.
- A delivery is claimed in one D1 statement before it is written (`gate_delivery`): an HMAC of the inbox, the sender's own
  headers (SIGNED in `stamp.ts`, with or without a Message-ID) and the body's digest, so a mail handed over again, or twice at
  once, is written once. A write whose answer never came keeps its claim for 15 minutes. Two days, no content.
- The inbox's `perHour` is its claims of the hour, taken in the same statement. Mail turned away, or a write that failed and wrote
  nothing (its claim given back), never counts; past it, or past 2000 mails handed over an hour, mail waits.
- A header block past 256 KiB is turned away before it is split into headers.
- A head (search) is checked by its headers only: its server-made preview is not shown. A whole mail is checked one at a time.
- An address shared by a connected mailbox and an agent inbox names neither for a manager: the id does (`src/manage/mailboxes.ts`).
- What is kept of a mail: its new id in the activity record (`mail.delivered`), and a count of mails turned away an hour.
- Event cursors are sealed (`src/events/received.ts`): an IMAP folder's UIDVALIDITY and next UID never reach an agent.

## Not an inbox: an alias preset

A grant on a connected mailbox can be narrowed to one alias (recipient rule plus From rule, a preset in the grant editor). That is a
convenience: the agent works inside that mailbox, sees everyone a mail was written to, and the folder names. Use an inbox when the
agent must see nothing else.

## Set up on a Cloudflare copy

1. Put the domain (or a subdomain kept for agents) on the Cloudflare account that runs the Worker, and turn on Email Routing for it.
2. Add a routing rule to the Worker: the catch-all of an agents-only domain, or one custom address per inbox. A subdomain takes
   one rule per address.
3. Set the Worker variable `GATE_DOMAINS`, such as `agents.example.com=you@example.com`. The address is the person's sign-in
   address; more domains after commas. A domain named twice is given to no one.
4. To send: on Workers Paid, onboard the domain for sending, then uncomment the `send_email` binding `MAIL_OUT` in
   `wrangler.jsonc` and deploy. Without it inboxes read and draft only.
5. In the panel, Mailboxes, Add an agent inbox: the address, the mailbox it lands in, and who may write to it.

Docker and the standalone server take no inbound mail: `GATE_DOMAINS` is not read there.

## Limits

- One inbound mail is read whole into memory: up to 10 MiB (`limits.ts`); a larger one is turned away.
- Cloudflare sees the mail of a domain it receives for. A copy with inboxes says so on its privacy page.
- Sending carries the draft's text, HTML and files. A body the server cut, or files past 25 MB, are not sent.
- A sent mail is not filed in the landing mailbox's Sent, which is the person's own: the activity record keeps the send.
