// The made-up own domains of `bun run dev:mock` (mock-domains.ts answers for them): one ready on a relay with SMTP, one waiting on
// Resend, one just added with no way in chosen, one lapsed on the same Cloudflare account whose SMTP login was turned down, and a
// shared domain. The copy offers no routing of its own here (INBOX_COPY_ROUTING off), as the hosted one. Adding northwind.studio or rivers.family itself, rather
// than the subdomain the Add domain page suggests, shows the warning of mail that goes elsewhere.
import type { DnsRecord, DomainCheck, DomainRow, Domains, Hold } from "../../../src/panel/types.ts"
import { DAY, now } from "./mock-data.ts"

export const SHARED = ["mailvalet.example"]
const CLOUDFLARE_MX = ["route1.mx.cloudflare.net", "route2.mx.cloudflare.net", "route3.mx.cloudflare.net"]
const RESEND_SENDING = (name: string): DnsRecord[] => [
  { type: "MX", name: `send.${name}`, value: "feedback-smtp.us-east-1.amazonses.com", priority: 10, purpose: "sending" },
  { type: "TXT", name: `send.${name}`, value: "v=spf1 include:amazonses.com ~all", priority: null, purpose: "sending" },
  { type: "TXT", name: `resend._domainkey.${name}`, value: "p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7mock", priority: null, purpose: "sending" },
]
/** Made-up domains whose mail already goes elsewhere, by the hosts their MX names. */
export const MX_ELSEWHERE: Record<string, string[]> = { "northwind.studio": ["in1-smtp.messagingengine.com", "in2-smtp.messagingengine.com"], "rivers.family": ["aspmx.l.google.com", "alt1.aspmx.l.google.com"] }
/** Made-up registrable domains whose DNS is on Cloudflare: harbor.dev fits the relay at its apex, rivers.family's mail goes elsewhere. */
export const ON_CLOUDFLARE = ["harbor.dev", "rivers.family"]
export const LIMITS: Domains["limits"] = { domains: 10, sharedInboxes: 5, sharedRecipientsADay: 20 }

export type Mock = Omit<DomainRow, "inboxes"> & { token: string; checks: DomainCheck[]; tries: number }

const at = (ago: number) => now() - ago
export const domains: Mock[] = [
  { id: "dm_relay", name: "agents.rivers.family", provider: "relay", carrier: "smtp", ownership: "verified", receiving: "ready", sending: "ready", verifiedAt: at(18 * DAY), checkedAt: at(3600), createdAt: at(20 * DAY), token: "Hk2mQ9vXa7Lp", tries: 0, checks: [
    { kind: "check", outcome: "still_verified", at: at(3600) },
    { kind: "sending", outcome: "test_sent", at: at(17 * DAY) },
    { kind: "sending", outcome: "smtp", at: at(17 * DAY + 60) },
    { kind: "check", outcome: "verified", at: at(18 * DAY) },
    { kind: "provider", outcome: "relay", at: at(19 * DAY) },
  ] },
  { id: "dm_resend", name: "bots.northwind.studio", provider: "resend", carrier: "resend", ownership: "pending", receiving: "unchecked", sending: "off", verifiedAt: null, checkedAt: null, createdAt: at(7200), token: "Zt4wPq8sNc1R", tries: 0, checks: [
    { kind: "provider", outcome: "resend", at: at(7200) },
  ] },
  { id: "dm_new", name: "mail.harbor.dev", provider: "none", carrier: "cloudflare", ownership: "pending", receiving: "unchecked", sending: "off", verifiedAt: null, checkedAt: null, createdAt: at(600), token: "Qe8nVd2pHs6T", tries: 0, checks: [] },
  { id: "dm_old", name: "old-project.dev", provider: "cloudflare", carrier: "smtp", ownership: "lapsed", receiving: "failing", sending: "suspended", verifiedAt: at(90 * DAY), checkedAt: at(DAY), createdAt: at(120 * DAY), token: "Lr7bYe3uWd5K", tries: 0, checks: [
    { kind: "check", outcome: "lapsed", at: at(DAY) },
    { kind: "check", outcome: "record_missing", at: at(2 * DAY) },
    { kind: "sending", outcome: "refused", at: at(9 * DAY) },
  ] },
]

/** The domains inboxes may be made on now: the shared ones, then the person's proven ones. */
export const inboxDomains = (): string[] => [...SHARED, ...domains.filter((one) => one.ownership === "verified").map((one) => one.name).sort()]

/** What an inbox at `address` holds now, as src/domains/hold.ts reads it. */
export function holdOf(address: string, paused: boolean): Hold | null {
  const name = address.slice(address.lastIndexOf("@") + 1)
  if (SHARED.includes(name)) return { kind: "shared", sends: !paused, paused }
  const domain = domains.find((one) => one.name === name)
  if (!domain || domain.ownership !== "verified") return null
  return { kind: "own", sends: !paused && domain.sending === "ready", paused }
}

/** The records the domain needs, as src/domains/providers.ts makes them. */
export function recordsOf(domain: Mock): DnsRecord[] {
  const proof: DnsRecord = { type: "TXT", name: `_mailvalet.${domain.name}`, value: `mailvalet-verify=${domain.token}`, priority: null, purpose: "ownership" }
  const hosts = domain.provider === "none" ? [] : domain.provider === "resend" ? ["inbound-smtp.us-east-1.amazonaws.com"] : domain.provider === "mta" ? ["mx.mailvalet.example"] : CLOUDFLARE_MX
  const receiving = hosts.map((value, index): DnsRecord => ({ type: "MX", name: domain.name, value, priority: domain.provider === "resend" ? 10 : index + 1, purpose: "receiving" }))
  const sending = domain.provider === "resend" || domain.carrier === "resend" ? RESEND_SENDING(domain.name) : []
  return [proof, ...receiving, ...sending]
}
