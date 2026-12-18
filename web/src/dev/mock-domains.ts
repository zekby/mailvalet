// Own domains for `bun run dev:mock` (mock.ts): the domain routes of the panel API over the made-up list of mock-domain-data.ts.
// Names are read by the Worker's own rules (src/domains/names.ts), so the Add domain page meets the refusals it would there.
import { apexOf, domainName, underShared } from "../../../src/domains/names.ts"
import type { DomainCloudflareBody, DomainCloudflareSet, DomainProviderBody, DomainRow, DomainSendingBody, DomainView, Domains, NewDomainBody } from "../../../src/panel/types.ts"
import { DAY, now } from "./mock-data.ts"
import { domains, LIMITS, type Mock, MX_ELSEWHERE, ON_CLOUDFLARE, recordsOf, SHARED } from "./mock-domain-data.ts"
import { empty, gone, json, refuse } from "./mock-http.ts"

export type InboxLinks = { countOn: (name: string) => number; dropOn: (name: string) => void }

const update = (domain: Mock, patch: Partial<Mock>) => Object.assign(domain, patch)

function rowOf(domain: Mock, links: InboxLinks): DomainRow {
  const { id, name, provider, carrier, ownership, receiving, sending, verifiedAt, checkedAt, createdAt } = domain
  return { id, name, provider, carrier, ownership, receiving, sending, verifiedAt, checkedAt, createdAt, inboxes: links.countOn(name) }
}

function viewOf(domain: Mock, links: InboxLinks): DomainView {
  const elsewhere = MX_ELSEWHERE[domain.name]
  const apex = apexOf(domain.name) === domain.name
  return {
    ...rowOf(domain, links),
    records: recordsOf(domain),
    claimEndsAt: domain.ownership === "pending" ? domain.createdAt + 3 * DAY : null,
    checks: domain.checks.slice(0, 10),
    endpoint: domain.provider === "relay" ? `https://mailvalet.example.com/api/inbound/relay/${domain.id}` : null,
    apexConflict: elsewhere ? { hosts: elsewhere, suggest: apex ? `agents.${domain.name}` : null } : null,
    cloudflare: ON_CLOUDFLARE.includes(apexOf(domain.name) ?? "") ? { relay: apex && !elsewhere } : null,
  }
}

const noted = (domain: Mock, kind: string, outcome: string) => domain.checks.unshift({ kind, outcome, at: now() })

/** A pending domain is found on the second check; a lapsed one stays lapsed. */
function verify(domain: Mock) {
  domain.tries += 1
  domain.checkedAt = now()
  const outcome = domain.ownership === "lapsed" ? "lapsed" : domain.ownership === "verified" ? "still_verified" : domain.tries > 1 ? "verified" : "record_missing"
  if (outcome === "verified") {
    const receiving = domain.provider === "none" ? "unchecked" : "ready"
    update(domain, { ownership: "verified", verifiedAt: now(), receiving, sending: domain.carrier === "cloudflare" && domain.provider !== "cloudflare" ? "off" : "ready" })
  }
  noted(domain, "check", outcome)
  return outcome
}

/** Sets the carrier as src/domains/sending.ts does; a refusal, or null once it is set. */
function setSending(domain: Mock, body: DomainSendingBody): Response | null {
  if (body.kind === "cloudflare" && domain.provider !== "cloudflare") return refuse("not_cloudflare", "This copy's Cloudflare sends only for a domain whose mail comes in through it.", 422)
  if (body.kind === "smtp" && body.password === "wrong") return refuse("refused", "The SMTP server did not take that login.", 422)
  if (body.kind === "smtp" && body.host.startsWith("down.")) return refuse("unreachable", "The SMTP server did not answer over TLS on that port.", 502)
  if (body.kind === "resend" && !body.key && domain.provider !== "resend") return refuse("no_key", "Give a Resend key for this domain.", 422)
  const ready = body.kind === "smtp" || (domain.ownership === "verified" && (body.kind === "resend" || domain.receiving === "ready"))
  update(domain, { carrier: body.kind, sending: ready ? "ready" : "off" })
  noted(domain, "sending", body.kind)
  return null
}

/** Sets up the person's own Cloudflare as src/domains/cloudflare-setup.ts does: the relay only at an apex whose mail goes nowhere else. */
function setUpCloudflare(domain: Mock, sent: DomainCloudflareBody, links: InboxLinks): Response {
  const relay = sent.setup === "relay"
  if (relay && apexOf(domain.name) !== domain.name) return refuse("not_apex", "Email Routing sends every address to a Worker only at the top of a zone. Bring its mail in with Resend.", 422)
  if (relay && MX_ELSEWHERE[domain.name]) return refuse("mx_conflict", `${domain.name} gets its mail elsewhere now. Add agents.${domain.name} for agents instead, with Resend.`, 422)
  if (relay) {
    update(domain, { provider: "relay", receiving: "unchecked" })
    noted(domain, "provider", "relay")
  }
  noted(domain, "cloudflare", sent.setup)
  const script = relay ? `mailvalet-relay-${domain.name.replaceAll(".", "-")}` : null
  const outcome = verify(domain)
  return json({ view: viewOf(domain, links), outcome, script, wrote: 1, literalRules: 0, tokens: "https://dash.cloudflare.com/?to=/:account/api-tokens" } satisfies DomainCloudflareSet)
}

/** The domain routes of the panel API, over the made-up list. `links` reads and removes the inboxes on a domain. */
export function domainAnswer(method: string, path: string, body: unknown, links: InboxLinks): Response | null {
  if (method === "GET" && path === "/domains") {
    const rows = domains.map((one) => rowOf(one, links)).sort((a, b) => a.name.localeCompare(b.name))
    return json({ rows, shared: SHARED, providers: ["relay", "resend", "mta"], carriers: ["smtp", "resend"], provisioning: true, limits: LIMITS } satisfies Domains)
  }
  if (method === "POST" && path === "/domains") {
    const name = domainName((body as NewDomainBody).name)
    if (!name) return refuse("bad_name", "Give a domain name, like agents.example.com.", 422)
    if (underShared(SHARED, name)) return refuse("shared", "That domain is one of this copy's shared domains: make inboxes on it without adding it.", 422)
    if (domains.some((one) => one.name === name)) return refuse("yours", "You added that domain already.", 422)
    if (domains.length >= LIMITS.domains) return refuse("too_many", `One person can add ${LIMITS.domains} domains.`, 422)
    const added: Mock = { id: `dm_${crypto.randomUUID().slice(0, 8)}`, name, provider: "none", carrier: "cloudflare", ownership: "pending", receiving: "unchecked", sending: "off", verifiedAt: null, checkedAt: null, createdAt: now(), token: crypto.randomUUID().slice(0, 12), checks: [], tries: 0 }
    domains.push(added)
    return json(viewOf(added, links))
  }
  const match = path.match(/^\/domains\/([^/]+)(\/[a-z/]+)?$/)
  if (!match) return null
  const index = domains.findIndex((one) => one.id === match[1])
  const domain = domains[index]
  if (!domain) return gone()
  const part = `${method} ${match[2] ?? ""}`
  if (part === "GET ") return json(viewOf(domain, links))
  if (part === "DELETE ") {
    domains.splice(index, 1)
    links.dropOn(domain.name)
    return empty()
  }
  if (part === "POST /verify") return json({ outcome: verify(domain), view: viewOf(domain, links) })
  if (part === "PUT /provider") {
    const sent = body as DomainProviderBody
    if (sent.provider === "resend" && !sent.key.startsWith("re_")) return refuse("bad_input", "That does not look right. Check what you typed.", 400)
    update(domain, { provider: sent.provider, receiving: "unchecked", sending: domain.carrier === "cloudflare" ? "off" : domain.sending })
    noted(domain, "provider", sent.provider)
    const secret = sent.provider === "relay" ? `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "") : null
    return json({ view: viewOf(domain, links), secret })
  }
  if (part === "POST /cloudflare") return setUpCloudflare(domain, body as DomainCloudflareBody, links)
  if (part === "POST /connect") {
    if (domain.provider === "resend") return json({ dnsHost: "Cloudflare", links: [{ by: "resend", purpose: "mail", url: "https://resend.com/domains" }] })
    return json(domain.name.endsWith("rivers.family") ? { dnsHost: "Cloudflare", links: [{ by: "domain_connect", purpose: "dns", url: "https://dash.cloudflare.com/" }] } : { dnsHost: null, links: [] })
  }
  if (part === "PUT /sending") return setSending(domain, body as DomainSendingBody) ?? json({ view: viewOf(domain, links), ready: domain.sending === "ready" })
  if (part === "DELETE /sending") {
    update(domain, { carrier: "cloudflare", sending: domain.provider === "cloudflare" && domain.receiving === "ready" ? "ready" : "off" })
    noted(domain, "sending", "removed")
    return empty()
  }
  if (part === "POST /sending/test") {
    const carried = domain.carrier !== "cloudflare" || domain.provider === "cloudflare"
    if (domain.ownership !== "verified" || domain.sending === "suspended" || !carried) return refuse("not_ready", "This domain cannot send yet: prove it, then set how it sends.", 422)
    domain.sending = "ready"
    noted(domain, "sending", "test_sent")
    return json({ sent: true })
  }
  return null
}
