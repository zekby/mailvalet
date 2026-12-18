// The words the panel uses for a domain's states, its providers and carriers, and what a check found.
import type { CarrierKind, DnsRecord, DomainCheck, DomainOutcome, DomainProvider, DomainRow, Ownership, Receiving, Sending } from "../../../src/panel/types.ts"
import { relative } from "./time.ts"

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
  none: { label: "Not set", says: "Choose how its mail comes in." },
  relay: { label: "Your Cloudflare", says: "Email Routing on your own Cloudflare account, and a small relay Worker of its own, set up in one go." },
  resend: { label: "Your Resend", says: "Your Resend account takes the mail and hands it over with a signed webhook." },
  cloudflare: { label: "Same Cloudflare account", says: "For a domain whose DNS is on the Cloudflare account that runs this Mailvalet." },
  mta: { label: "This copy's mail server", says: "MX records point at the mail server this Mailvalet runs." },
}

export const CARRIER: Record<CarrierKind, Choice> = {
  smtp: { label: "Your SMTP server", says: "Any mail host you can sign in to, on port 465 or 587." },
  resend: { label: "Your Resend", says: "Sends with your Resend key. Resend asks for its own DKIM and SPF records." },
  cloudflare: { label: "Same Cloudflare account", says: "Sends through the Cloudflare account that runs this Mailvalet, for a domain whose mail comes in through it." },
}

/** No carrier of the person's own: agents read and write drafts, and nothing leaves. */
export const DRAFT_ONLY: Choice = { label: "Read & draft only", says: "Agents read and write drafts. Nothing is sent." }

/** Whether the domain's inboxes have no way to send: the same Cloudflare account carries only for a domain whose mail comes through it. */
export const draftOnly = (row: Pick<DomainRow, "carrier" | "provider">): boolean => row.carrier === "cloudflare" && row.provider !== "cloudflare"

/** The carrier as the card names it, or the draft-only word when there is none. */
export const carrierLabel = (row: Pick<DomainRow, "carrier" | "provider">): string => (draftOnly(row) ? DRAFT_ONLY.label : CARRIER[row.carrier].label)

/** The domain's sending state, or the draft-only word when it has no way to send. */
export const sendingState = (row: Pick<DomainRow, "carrier" | "provider" | "sending">): Said =>
  row.sending !== "suspended" && draftOnly(row) ? { label: DRAFT_ONLY.label, tone: "idle" } : SENDING[row.sending]

/** What the domain's proof asks of the person next. */
export function ownershipSays(row: Pick<DomainRow, "ownership" | "verifiedAt">): string {
  if (row.ownership === "pending") return "Add one TXT record, then verify."
  if (row.ownership === "lapsed") return "The TXT record is gone. Put it back."
  return `Proven ${row.verifiedAt ? relative(row.verifiedAt) : "already"}. Checked again every day.`
}

const NOT_SET: Said = { label: PROVIDER.none.label, tone: "idle" }

/** The domain's receiving state, or Not set while no way in is chosen. */
export const receivingState = (row: Pick<DomainRow, "receiving" | "provider">): Said => (row.provider === "none" ? NOT_SET : RECEIVING[row.receiving])

const RECEIVING_SAYS: Record<Receiving, string> = { unchecked: "Add the MX records, then verify.", ready: "", failing: "Its MX records do not point here yet." }

/** What its receiving asks of the person next, or how its mail comes in. */
export function receivingSays(row: Pick<DomainRow, "receiving" | "provider">): string {
  if (row.provider === "none") return PROVIDER.none.says
  return row.receiving === "ready" ? `Comes in through ${PROVIDER[row.provider].label}.` : RECEIVING_SAYS[row.receiving]
}

const SENDING_SAYS: Record<Sending, string> = {
  off: "Starts once the domain is verified and its records are in place.",
  ready: "",
  suspended: "The carrier turned the login or key down. Save a new one.",
}

/** What its sending asks of the person next, or how its mail goes out. */
export function sendingSays(row: Pick<DomainRow, "ownership" | "sending" | "carrier" | "provider">): string {
  if (row.ownership === "lapsed") return "Waits for the proof to come back."
  if (row.sending !== "suspended" && draftOnly(row)) return "Agents read and write drafts."
  return row.sending === "ready" ? `Sends through ${CARRIER[row.carrier].label}.` : SENDING_SAYS[row.sending]
}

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

/** A setup in the person's own Cloudflare that went through; any other code is where it stopped. */
const CLOUDFLARE_DONE = new Map([
  ["relay", "Set up with Cloudflare"],
  ["records", "Records written in Cloudflare"],
])

const isOutcome = (code: string): code is DomainOutcome => Object.hasOwn(OUTCOME, code)
const isProvider = (code: string): code is DomainProvider => Object.hasOwn(PROVIDER, code)
const isCarrier = (code: string): code is CarrierKind => Object.hasOwn(CARRIER, code)

const SENDING_TONE = new Map<string, Tone>([
  ["test_sent", "ok"],
  ["test_failed", "bad"],
  ["refused", "bad"],
])

/** How one line of a domain's recent activity reads at a glance. */
export function checkTone(check: DomainCheck): Tone {
  if (check.kind === "check") return isOutcome(check.outcome) ? OUTCOME[check.outcome].tone : "idle"
  if (check.kind === "cloudflare") return CLOUDFLARE_DONE.has(check.outcome) ? "ok" : "bad"
  return check.kind === "sending" ? (SENDING_TONE.get(check.outcome) ?? "idle") : "idle"
}

/** One line of a domain's recent activity, from the codes kept for it. */
export function checkLine(check: DomainCheck): string {
  if (check.kind === "check") return isOutcome(check.outcome) ? OUTCOME[check.outcome].title : "Checked"
  if (check.kind === "provider") return `Mail comes in through ${isProvider(check.outcome) ? PROVIDER[check.outcome].label : "a new provider"}`
  if (check.kind === "cloudflare") return CLOUDFLARE_DONE.get(check.outcome) ?? "Cloudflare setup stopped"
  return SENDING_EVENT.get(check.outcome) ?? `Sends through ${isCarrier(check.outcome) ? CARRIER[check.outcome].label : "a new carrier"}`
}
