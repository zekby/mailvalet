# Security

Report a vulnerability privately: use GitHub's "Report a vulnerability" on this repository's Security tab, or the address on
https://mailvalet.app/security

Please do not open a public issue for it.

Say what is affected and how to reproduce it. You get an answer within a few days, and a fix or a plan before anything is made public.

## What Mailvalet protects

- A mailbox's app password is sealed with AES-256-GCM under `TOKEN_KEY`, bound to its mailbox (`src/core/crypto.ts`), and opened only for the length of one call. It is sent only to the mail server found when the mailbox was connected: the JMAP origin (`src/jmap/client.ts`), or the IMAP and SMTP hosts, over TLS (`src/imap/server.ts`). The user types or explicitly approves the destinations and ports before login (`src/mailboxes/connect.ts`).
- Each agent reaches only the mailboxes its person granted, at the level and inside the rules of that grant (`src/grants/rules.ts`, `src/mcp/call.ts`). Every mail read back from the server is checked against the rules in code (`src/tools/view.ts`).
- A sender rule requires a DMARC pass from an authserv-id trusted for the exact receiving service. The receiver must strip inbound headers claiming that id. Where no id is trusted (Microsoft 365, other servers), Mailvalet checks DKIM and DMARC of the whole mail itself (`src/mail/sender-check.ts`): mail up to 1 MiB, a bounded number per call, its one From equal to the server's parsed From; anything else stays hidden. DMARC establishes authorization for a domain. It cannot establish the identity of a person.
- An agent sends only drafts it wrote itself, and under `ask` only after the person's yes (`src/tools/send.ts`, `src/asks/`).
- Mail text given to an agent has hidden HTML and invisible characters removed and is fenced as data (`src/text/`).
- No mail is stored. The activity record holds ids and counts, never a subject, an address or a body (`src/mcp/activity.ts`).
- A Cloudflare API token given to set up a domain is sent only to `https://api.cloudflare.com`, within that one request, and never stored: not in D1, a log, an error report, an answer or the browser's storage (`src/domains/cloudflare-setup.ts`). Every read and check runs before the first write; it changes only records it marked, and an active catch-all only after the person confirms. Delete the token afterwards; the panel links to it.
- An agent key is stored as a SHA-256 hash (`src/auth/agent-keys.ts`).
- Managing grants and issuing agent credentials are separate permissions. Enabling key issuance can give the manager indirect access to mail and sign-in codes. Removing a manager leaves issued agent keys active. Rotate those keys in the panel to revoke them.
- A copy's address is `PUBLIC_URL`, set by whoever deploys it and never read from a request. A copy without it, `TOKEN_KEY` or `AUTH_SECRET` answers 503 and nothing else (`src/core/setup.ts`). The keys are Worker secrets, never rows in D1.
- Nobody signs in while `SIGN_IN_ALLOW` is unset. A removed address, its sessions and its keys stay blocked until the address is allowed again (`src/auth/allow.ts`).
- A new key, a new sign-in method, the `full` level and deleting the account take a sign-in from the last 15 minutes (`src/auth/session.ts`).
- `/mcp` and `/mcp/manage` answer only on the copy's own host, never a page of another site, and read a body only after the key or token held (`src/mcp/route.ts`).
- Private responses use `Cache-Control: no-store`. Worker invocation logging is disabled. Configure reverse proxies to omit request paths and queries.
- A log line or an error report names what failed and where in the code. It never holds a request, an error's message or a person (`src/core/logs.ts`).

## What it cannot promise

A manager made to manage holds the keys of the agents it makes and opens mail up to `ask` for them: trust it as an agent that reads (`src/manage/README.md`).

A model that reads mail from strangers can be talked into things. The fence and the cleaning lower that risk; they do not remove it. Give `full` only to an agent and a mailbox where a wrong mail does little harm, and use the send rules.
