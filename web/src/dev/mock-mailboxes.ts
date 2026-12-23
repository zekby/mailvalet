// Connected mailboxes for `bun run dev:mock` (mock.ts): connecting one by app password or a provider's sign-in, and removing one.
import { providerOfHost } from "../../../src/mailboxes/providers.ts"
import type { ApiError, ConnectBody, MailProvider, MailSignIn, Outreach, ProviderAnswer, SignInBody } from "../../../src/panel/types.ts"
import { agents, limits, mailboxes, now, shapes } from "./mock-data.ts"
import { empty, gone, json, refuse } from "./mock-http.ts"
import { mailboxesPage } from "./mock-lists.ts"

/** Made-up domains hosted at a provider, as their DNS would tell the Worker. */
const HOSTED: Record<string, MailProvider> = { "rivers.family": "google", "northwind.studio": "fastmail", "contoso.test": "microsoft" }

/** The connected mailbox routes of the panel API, over the made-up list of mock-data.ts. */
export function mailboxAnswer(method: string, path: string, query: URLSearchParams, body: unknown): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/mailboxes") return json(mailboxesPage(query))
  if (method === "GET" && path === "/provider") {
    const domain = query.get("domain") ?? ""
    return json({ provider: providerOfHost(domain) ?? HOSTED[domain] ?? null } satisfies ProviderAnswer)
  }
  if (method === "GET" && (match = path.match(/^\/mailboxes\/([^/]+)\/shape$/))) {
    const shape = shapes[match[1]!]
    return shape ? json(shape) : refuse("refused", "The mail server did not take the password.", 502)
  }
  if (method === "POST" && path === "/mailboxes") {
    const sent = body as ConnectBody
    if (sent.address.endsWith("@nowhere.test")) return refuse("no_server", "We found no mail server for this address. Give your mail server's names.", 422)
    // As src/mailboxes/connect.ts: the servers found always wait for the person's choice of one.
    const domain = sent.address.split("@")[1] ?? ""
    const servers = [`IMAP imap.${domain}:993 + SMTP smtp.${domain}:465`, `IMAP imap.${domain}:993 + SMTP smtp.${domain}:587 (STARTTLS)`]
    if (!servers.includes(sent.approved ?? "")) return json({ error: "confirm", said: "Choose only servers your mail provider lists for signing in. Your app password will go to the selected servers.", servers } satisfies ApiError, 422)
    const old = mailboxes.find((box) => box.address === sent.address)
    if (old) old.problem = null
    else mailboxes.push({ id: `mb_${mailboxes.length + 1}`, address: sent.address, server: `imap.${domain}`, problem: null, auth: "password", createdAt: now() })
    return json({ id: old?.id ?? mailboxes.at(-1)!.id })
  }
  if (method === "POST" && (match = path.match(/^\/mailboxes\/sign-in\/(google|microsoft)$/))) {
    const sent = body as SignInBody
    const old = mailboxes.find((box) => (sent.mailboxId ? box.id === sent.mailboxId : box.address === sent.address))
    const auth = match[1] as MailSignIn
    if (old) Object.assign(old, { problem: null, auth })
    else mailboxes.push({ id: `mb_${mailboxes.length + 1}`, address: sent.address, server: auth === "google" ? "imap.gmail.com" : "outlook.office365.com", problem: null, auth, createdAt: now() })
    // The real answer is the provider's consent page; the mock comes straight back as if it had answered yes.
    return json({ url: "/panel/mailboxes?connected=1" })
  }
  if (method === "PUT" && (match = path.match(/^\/mailboxes\/([^/]+)\/outreach$/))) {
    limits.set(match[1]!, body as Outreach)
    return empty()
  }
  if (method === "DELETE" && (match = path.match(/^\/mailboxes\/([^/]+)$/))) {
    const index = mailboxes.findIndex((box) => box.id === match![1])
    if (index < 0) return gone()
    mailboxes.splice(index, 1)
    for (const agent of agents) agent.grants = agent.grants.filter((grant) => grant.mailboxId !== match![1])
    return empty()
  }
  return null
}
