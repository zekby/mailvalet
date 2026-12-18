// The words the panel uses for a domain's states, its providers and carriers, and what a check found.
import type { CarrierKind, DnsRecord, DomainCheck, DomainOutcome, DomainProvider, DomainRow, Ownership, Receiving, Sending } from "../../../src/panel/types.ts"

/** How a state reads at a glance: fine, waiting on the person or on DNS, broken, or not set. */
export type Tone = "ok" | "wait" | "bad" | "idle"
export type Said = { label: string; tone: Tone }

export const OWNERSHIP: Record<Ownership, Said> = {
  pending: { label: "Waiting for TXT", tone: "wait" },
  verified: { label: "Verified", tone: "ok" },
  lapsed: { label: "Lapsed", tone: "bad" },
}

export const RECEIVING: Record<Receiving, Said> = {
  unchecked: { label: "Not checked", tone: "idle" },
  ready: { label: "Ready", tone: "ok" },
  failing: { label: "MX not set", tone: "bad" },
}

const SENDING: Record<Sending, Said> = {
  off: { label: "Not ready", tone: "wait" },
  ready: { label: "Ready", tone: "ok" },
  suspended: { label: "Stopped", tone: "bad" },
}

export type Choice = { label: string; says: string }

export const PROVIDER: Record<DomainProvider, Choice> = {
  relay: { label: "Your Cloudflare", says: "Free. Email Routing on your own Cloudflare account, and a small relay Worker you deploy in one click." },
  resend: { label: "Your Resend", says: "Free tier. Your Resend account takes the mail and hands it over with a signed webhook." },
  cloudflare: { label: "This copy's Cloudflare", says: "For a domain whose DNS is on the Cloudflare account that runs this Mailvalet." },
  mta: { label: "This copy's mail server", says: "MX records point at the mail server this Mailvalet runs." },
}

export const CARRIER: Record<CarrierKind, Choice> = {
  smtp: { label: "Your SMTP server", says: "Any mail host you can sign in to, on port 465 or 587." },
  resend: { label: "Your Resend", says: "Sends with your Resend key. Resend asks for its own DKIM and SPF records." },
  cloudflare: { label: "This copy's Cloudflare", says: "Sends through this Mailvalet, for a domain whose mail comes in through its Cloudflare." },
}

/** No carrier of the person's own: agents read and write drafts, and nothing leaves. */
export const DRAFT_ONLY: Choice = { label: "Read & draft only", says: "Agents read and write drafts. Nothing is sent." }

/** Whether the domain's inboxes have no way to send: the copy's Cloudflare carries only for a domain whose mail comes through it. */
export const draftOnly = (row: Pick<DomainRow, "carrier" | "provider">): boolean => row.carrier === "cloudflare" && row.provider !== "cloudflare"

/** The carrier as the card names it, or the draft-only word when there is none. */
export const carrierLabel = (row: Pick<DomainRow, "carrier" | "provider">): string => (draftOnly(row) ? DRAFT_ONLY.label : CARRIER[row.carrier].label)

/** The domain's sending state, or the draft-only word when it has no way to send. */
export const sendingState = (row: Pick<DomainRow, "carrier" | "provider" | "sending">): Said =>
  row.sending !== "suspended" && draftOnly(row) ? { label: DRAFT_ONLY.label, tone: "idle" } : SENDING[row.sending]

export const PURPOSE: Record<DnsRecord["purpose"], Choice> = {
  ownership: { label: "Ownership", says: "Proves the domain is yours." },
  receiving: { label: "Receiving", says: "Brings its mail in." },
  sending: { label: "Sending", says: "Lets your carrier send as the domain." },
}

export type Outcome = { title: string; said: string; tone: Exclude<Tone, "idle"> }

export const OUTCOME: Record<DomainOutcome, Outcome> = {
  verified: { tone: "ok", title: "Domain verified", said: "The TXT record is in place. The domain is yours now." },
  still_verified: { tone: "ok", title: "Still verified", said: "The TXT record is still in place." },
  record_missing: { tone: "wait", title: "TXT record not found yet", said: "DNS can take a few hours to show a new record. Check that the name and value match, then check again later." },
  held_by_another: { tone: "bad", title: "Another account holds this domain", said: "Its TXT record is still in DNS. The domain moves to you once that record is gone." },
  lapsed: { tone: "bad", title: "Domain lapsed", said: "The TXT record was missing for 3 days, so its inboxes stopped. Put the record back, then check again." },
  claim_renewed: { tone: "wait", title: "New TXT value", said: "The old claim ran out, so the domain has a new TXT value. Change the record in DNS, then check again." },
  dns_unanswered: { tone: "wait", title: "DNS did not answer", said: "Nothing changed. Try again in a few minutes." },
}

const SENDING_EVENT = new Map([
  ["removed", "Own sending login or key removed"],
  ["refused", "Sending stopped: the carrier turned the login or key down"],
  ["test_sent", "Test mail sent"],
  ["test_failed", "Test mail did not go out"],
])

const isOutcome = (code: string): code is DomainOutcome => Object.hasOwn(OUTCOME, code)
const isProvider = (code: string): code is DomainProvider => Object.hasOwn(PROVIDER, code)
const isCarrier = (code: string): code is CarrierKind => Object.hasOwn(CARRIER, code)

/** One line of a domain's recent activity, from the codes kept for it. */
export function checkLine(check: DomainCheck): string {
  if (check.kind === "check") return isOutcome(check.outcome) ? OUTCOME[check.outcome].title : "Checked"
  if (check.kind === "provider") return `Mail comes in through ${isProvider(check.outcome) ? PROVIDER[check.outcome].label : "a new provider"}`
  return SENDING_EVENT.get(check.outcome) ?? `Sends through ${isCarrier(check.outcome) ? CARRIER[check.outcome].label : "a new carrier"}`
}
