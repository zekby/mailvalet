# Inbox domains

The domains agent inboxes (`src/gate/README.md`) live on. Two kinds:

- **Own**: a person adds a domain in the panel and proves it in DNS. It is theirs while the proof stays.
- **Shared**: the copy's operator lists domains in the Worker variable `INBOX_DOMAINS` (comma-separated). Every person on the copy
  may make a few inboxes there under stricter rules. Unset: no shared domain. A shared domain, and every name under it, is never
  anyone's own.

```
panel --POST /domains--> pending, a TXT token (3 days)
      --POST /domains/:id/verify--> DoH: TXT _mailvalet.<domain> = mailvalet-verify=<token> --> verified
                                        MX at route1/2/3.mx.cloudflare.net --> receiving ready, sending ready
```

## Parts

| File | What it does |
|---|---|
| `names.ts` | A domain name (ICANN suffix, no IP), shared domains, the limits, reserved local parts, the operator's switches. |
| `store.ts` | Adding, reading and removing an own domain; its claim token and the records to put in DNS. |
| `check.ts` | The DNS check: proof, take-over, lapse, claim renewal, MX; each outcome kept as a code (`domain_operation`). |
| `hold.ts` | `mayHold`: whether an inbox holds now, from its binding (`inbox_binding`) and its domain. Pure. |

## What holds

- Three states, each its own: ownership (`pending`, `verified`, `lapsed`), receiving (`unchecked`, `ready`, `failing`), sending
  (`off`, `ready`, `suspended`). Only `verified` holds inboxes; sending is ready only with receiving, and never when suspended.
- One verified owner per name (a unique index). A second person's proof takes the name only when the first person's token is gone
  from DNS; the first person's row lapses in the same batch.
- A verified domain whose proof is missing for 3 days lapses at the next check. A pending claim past 3 days gets a new token at
  the next check; a pending domain unchecked 30 days past its claim is removed by the daily sweep.
- Removing a domain removes its inboxes, and their grants through the database's cascades.
- What is kept: the name, the states, the token, the outcome code of each check (30 days). Never what DNS answered.
- Only the browser adds, checks or removes a domain (`src/panel/routes/domains.ts`), 30 checks an hour a person. No manager's tool.
- `INBOX_PROVISIONING=off` stops new domains and inboxes; what exists stays.

## Limits

- 10 own domains a person, 50 inboxes a person, 5 of them on shared domains.
- Receiving needs the domain on the copy's Cloudflare account with Email Routing to the Worker. A copy that receives some other
  way (a relay, another provider) is a later provider kind (`DOMAIN_PROVIDERS`).
