# Inbox domains

The domains agent inboxes (`src/gate/README.md`) live on. Two kinds:

- **Own**: a person adds a domain in the panel and proves it in DNS. It is theirs while the proof stays.
- **Shared**: the copy's operator lists domains in the Worker variable `INBOX_DOMAINS` (comma-separated). Every person on the copy
  may make a few inboxes there under stricter rules. Unset: no shared domain. A shared domain, and every name under it, is never
  anyone's own.

```
panel --POST /domains--> pending, no provider (`none`), a TXT token (3 days), apexConflict when its MX already names hosts
      --PUT /domains/:id/provider--> how its mail comes in (Providers)
      --POST /domains/:id/cloudflare--> a one-time Cloudflare token: relay set up in one go, or its records written
      --PUT /domains/:id/sending--> how its inboxes send (Carriers)
      --POST /domains/:id/verify--> DoH: TXT _mailvalet.<domain> = mailvalet-verify=<token> --> verified
                                        every MX one of the provider's hosts --> receiving ready (none: unchecked)
                                        on Resend: verify asked, records and sending read again (refresh.ts)
cron, daily --> recheck the proven domains checked longest ago (sweep.ts)
```

## Providers

How an own domain's mail reaches the gate (`provider`, set with `PUT /domains/:id/provider`). Each costs the operator nothing. A
new domain has none (`none`): no MX is asked of it, and its receiving stays `unchecked` until the person chooses one.

| Provider | MX | Door |
|---|---|---|
| `cloudflare` | Cloudflare Email Routing on the copy's own account | the Worker's `email` handler; offered only with `INBOX_COPY_ROUTING=on`, kept by a domain already on it |
| `relay` | Email Routing on the person's own Cloudflare account | the relay Worker (`deploy/cloudflare-email-relay/`) posts to `/api/inbound/relay/:id`, signed with the domain's secret |
| `resend` | the person's own Resend account | Resend's signed webhook to `/api/inbound/resend/:id` |
| `mta` | the copy's own MTA (`INBOX_MX`) | its MTA Hooks to `/api/inbound/mta`, with `GATE_HOOK_KEY`; offered only when both are set |

A relay's secret is made each time `relay` is set and answered once; setting it again turns the old one away. `resend` takes the
person's Resend key, makes or finds the domain there with receiving on (and sending on when `resend` is also its carrier), and a
webhook to this copy; the webhook goes when the provider changes or the domain is removed. A new provider sets receiving back to
`unchecked` until the next check.

## Set up with Cloudflare

`POST /domains/:id/cloudflare` takes a one-time Cloudflare API token. The panel offers it when the name servers are Cloudflare's
(`cloudflare` in the view, read over DoH), and `relay` only at a zone's apex with no MX of another host.

- `relay`: zone, MX guard, Email Routing, catch-all, literal rules, the Worker and the records are all read first, then the
  domain's own Worker (`mailvalet-relay-<domain>`, at most 63 characters) is uploaded with `MAILVALET_INBOUND` and a new sealed
  `RELAY_SECRET`, workers.dev off, Email Routing on, the catch-all sent to it and the TXT record written. A catch-all in use is
  replaced only with `replaceCatchAll`.
- `records`: the domain's records written into its zone (apex or subdomain).

Records carry the comment `Mailvalet`: one already right is kept, one of Mailvalet's own is changed, other TXT records stay, and
another MX or CNAME at the name stops the setup before any write. The token goes only to `CLOUDFLARE_API` and is never kept.

Resend checks a domain's records only when asked. Each check of a proven domain on Resend (provider or carrier) asks it to verify
the domain when it has not and is not at it already, and keeps the records Resend asks for now; one Resend domain is asked once.
Resend failing or refusing leaves the check as DNS found it.

## Carriers

How an own domain's inboxes send (`carrier`, set with `PUT /domains/:id/sending`; `DELETE` goes back to `cloudflare`):

- `cloudflare`: the copy's `MAIL_OUT`, for a `cloudflare` domain only. Ready with receiving. Also what a domain without a carrier
  of its own holds: on any other provider it reads and drafts only.
- `smtp`: the person's own SMTP login, tried once at the exact host typed (465 TLS or 587 STARTTLS) before it is kept. The panel
  fills in Cloudflare Email Sending (`smtp.mx.cloudflare.net`, 465, user `api_token`, an API token as the password).
- `resend`: the person's Resend key (the provider's when none is given), with sending on there, and receiving only when Resend is
  also the provider. Ready once Resend sends for it: the domain verified, or each of its sending records (SPF, DKIM) while its
  receiving record still waits. A check turns it ready, never off: a send Resend turns down does that.

`POST /domains/:id/sending/test` sends one mail to the signed-in person's own address and sets an own carrier ready. A login or key
the carrier turns down at a send stops the domain's sending (`operations.ts`); a recipient or mail it refuses, or a sign-in answered
with a 4xx, fails that send only. Shared domains always send through `MAIL_OUT`.

## Parts

| File | What it does |
|---|---|
| `names.ts` | A domain name (ICANN suffix, no IP), shared domains, the limits, reserved local parts, the operator's switches. |
| `store.ts` | Adding, reading and removing an own domain; its claim token and view. |
| `providers.ts` | The MX hosts each provider needs and the records to put in DNS. Pure. |
| `config.ts` | Provider and carrier settings, sealed to the row's id with TOKEN_KEY (`config_enc`, `carrier_enc`). |
| `check.ts` | The DNS check: proof, take-over, lapse, claim renewal, MX; each outcome kept as a code (`domain_operation`). |
| `sweep.ts` | The daily recheck (at most 200 a run) and the lapse notice by mail: the domain's name and a link to its page only. |
| `setup.ts`, `sending.ts` | Setting the provider and the carrier. |
| `resend.ts` | The person's Resend account: domain, capabilities, records, verification, webhook, connect link. Every answer read through a schema. |
| `refresh.ts` | A check's look at Resend: verification asked, records kept, a Resend carrier turned ready. |
| `connect.ts` | Setup links (`POST /domains/:id/connect`): Domain Connect (`_domainconnect` TXT) and Resend's own link. |
| `conflict.ts` | `apexConflict`: other MX hosts already on the name, and `agents.<name>` instead; `cloudflare`: the zone is on Cloudflare. |
| `cloudflare-*.ts` | Set up with Cloudflare: token links (`-token`, pure), API client (`-api`), records (`-dns`), relay Worker (`-relay`), the flow (`-setup`). |
| `hold.ts` | `mayHold`: whether an inbox holds and sends now, from its binding (`inbox_binding`) and its domain. Pure. |

## What holds

- Three states, each its own: ownership (`pending`, `verified`, `lapsed`), receiving (`unchecked`, `ready`, `failing`), sending
  (`off`, `ready`, `suspended`). Only `verified` holds inboxes; sending is never ready when suspended.
- One verified owner per name (a unique index). A second person's proof takes the name only when the first person's token is gone
  from DNS; the first person's row lapses in the same batch.
- A verified domain whose proof is missing for 3 days lapses at the next check, the daily one included. A pending claim past 3
  days gets a new token at the next check; a pending domain unchecked 30 days past its claim is removed by the daily sweep.
- Removing a domain removes its inboxes, and their grants through the database's cascades.
- What is kept: the name, the states, the token, the sealed settings, the outcome code of each check (30 days). Never what DNS or
  a provider answered.
- Only the browser adds, sets up, checks or removes a domain (`src/panel/routes/domain*.ts`). No manager's tool.
- `INBOX_PROVISIONING=off` stops new domains and inboxes; what exists stays. `INBOX_SENDING=off` stops every inbox's sending.
  `INBOX_COPY_ROUTING=on` (the Worker only) offers the `cloudflare` provider and carrier; the door stays open either way.

## Limits

- 10 own domains a person, 50 inboxes a person, 5 of them on shared domains.
- 30 checks and setup links an hour a person, 20 provider changes and Cloudflare setups, 20 carrier changes, 5 test mails.
