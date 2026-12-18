// `bun run dev:mock`: answers /api/panel in the browser from made-up data, so the panel can be built without a mail server.
// Loaded only in mode "mock" (src/main.tsx); no build includes it.
import { ASK_DAYS } from "../../../src/asks/store.ts"
import { KEY_AGENTS_MAX } from "../../../src/auth/agent-keys.ts"
import { SEND_PER_DAY } from "../../../src/grants/rules.ts"
import { DAILY_CALLS } from "../../../src/guards/quota.ts"
import { MAILBOXES_MAX } from "../../../src/mailboxes/limits.ts"
import { providerOfHost } from "../../../src/mailboxes/providers.ts"
import { ACTIVITY_DAYS } from "../../../src/mcp/activity.ts"
import type { ApiError, ConnectBody, GrantBody, MailProvider, MailSignIn, ManagerRow, Managers, NewManagerBody, PanelState, Provider, ProviderAnswer, SignInBody } from "../../../src/panel/types.ts"
import { agents, asks, mailboxes, now, shapes } from "./mock-data.ts"
import { decide, today } from "./mock-activity.ts"
import { empty, gone, json, refuse } from "./mock-http.ts"
import { inboxAnswer } from "./mock-inboxes.ts"
import { activityCounts, agentPage, agentsPage, asksPage, callsOf, counts, grantPage, grantsPage, mailboxesPage, names } from "./mock-lists.ts"
import { overview } from "./mock-report.ts"
import { telegramAnswer, telegramState } from "./mock-telegram.ts"

const PAGE = 100

let paused = false
const linked: Record<Provider, boolean> = { google: true, github: false }
const managers: ManagerRow[] = [{ id: "mgr_1", name: "Orchestrator", may: "manage", agentKeys: false, expiresAt: null, createdAt: now() - 86_400, lastCallAt: now() - 3600 }]

/** Made-up domains hosted at a provider, as their DNS would tell the Worker. */
const HOSTED: Record<string, MailProvider> = { "rivers.family": "google", "northwind.studio": "fastmail", "contoso.test": "microsoft" }

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const newKey = () => `mvk_${crypto.randomUUID().replaceAll("-", "")}`

function state(): PanelState {
  return {
    me: { email: "sam@rivers.family" },
    signIn: (["google", "github"] as const).map((provider) => ({ provider, linked: linked[provider] })),
    mailSignIn: ["google", "microsoft"],
    paused,
    usage: { calls: today(), limit: DAILY_CALLS },
    counts: counts(),
    waiting: asks.filter((ask) => ask.state === "waiting").length,
    mcpUrl: "https://mailvalet.example.com/mcp",
    noticesByMail: true,
    telegram: telegramState(),
    limits: { mailboxes: MAILBOXES_MAX, keyAgents: KEY_AGENTS_MAX, sendsPerDay: SEND_PER_DAY, askDays: ASK_DAYS, activityDays: ACTIVITY_DAYS },
  }
}

function mailboxAnswer(method: string, path: string, query: URLSearchParams, body: unknown): Response | null {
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
  if (method === "DELETE" && (match = path.match(/^\/mailboxes\/([^/]+)$/))) {
    const index = mailboxes.findIndex((box) => box.id === match![1])
    if (index < 0) return gone()
    mailboxes.splice(index, 1)
    for (const agent of agents) agent.grants = agent.grants.filter((grant) => grant.mailboxId !== match![1])
    return empty()
  }
  return null
}

function agentAnswer(method: string, path: string, query: URLSearchParams, body: unknown): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/agents") return json(agentsPage(query))
  if (method === "POST" && path === "/agents") {
    const clientId = `c_${Math.random().toString(36).slice(2, 8)}`
    agents.push({ clientId, name: (body as { name: string }).name, keyed: true, grants: [], lastCallAt: null, calls: [0, 0, 0, 0, 0, 0, 0] })
    return json({ clientId, key: newKey() })
  }
  if ((match = path.match(/^\/agents\/([^/]+)$/))) {
    const index = agents.findIndex((agent) => agent.clientId === match![1])
    const agent = agents[index]
    if (method === "DELETE") {
      if (agent) agents.splice(index, 1)
      return empty()
    }
    if (!agent) return gone()
    if (method === "GET") return json(agentPage(agent.clientId, query.get("zone") ?? "UTC"))
    agent.name = (body as { name: string }).name
    return empty()
  }
  if (method === "POST" && (match = path.match(/^\/agents\/([^/]+)\/key$/))) return json({ clientId: match[1], key: newKey() })
  if (method === "GET" && (match = path.match(/^\/agents\/([^/]+)\/grants$/))) return json(grantsPage(match[1]!, query))
  if ((match = path.match(/^\/agents\/([^/]+)\/grants\/([^/]+)$/))) {
    const agent = agents.find((one) => one.clientId === match![1])
    const found = grantPage(match[1]!, match[2]!)
    if (!agent || !found) return gone()
    if (method === "GET") return json(found)
    agent.grants = agent.grants.filter((grant) => grant.mailboxId !== match![2])
    if (method === "PUT") agent.grants.push({ mailboxId: match[2]!, ...(body as GrantBody) })
    return empty()
  }
  return null
}

async function answer(method: string, path: string, query: URLSearchParams, body: unknown): Promise<Response> {
  await wait(method === "POST" && path === "/mailboxes" ? 1200 : 250)
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/state") return json(state())
  if (method === "GET" && (match = path.match(/^\/names\/(agents|mailboxes)$/))) return json(names(match[1]!, query))
  const listed = mailboxAnswer(method, path, query, body) ?? inboxAnswer(method, path, body) ?? agentAnswer(method, path, query, body) ?? telegramAnswer(method, path, body)
  if (listed) return listed
  if (method === "GET" && path === "/asks") return json(asksPage(query))
  if (method === "POST" && (match = path.match(/^\/asks\/([^/]+)$/))) {
    await wait(700)
    const ask = asks.find((one) => one.id === match![1])
    if (!ask || ask.state !== "waiting" || ask.expiresAt <= now()) return refuse("not_waiting", "This send no longer waits for an answer.", 409)
    const { yes } = body as { yes: boolean }
    if (paused && yes) return refuse("paused", "Resume agents to send this draft.", 409)
    return json(decide(ask, yes))
  }
  if (method === "GET" && path === "/activity") {
    const before = Number(query.get("before"))
    const rows = callsOf(query, true)
      .filter((row) => !before || row.id < before)
      .slice(0, PAGE)
    return json({ rows, next: rows.length === PAGE ? rows.at(-1)!.id : null })
  }
  if (method === "GET" && path === "/activity/counts") return json(activityCounts(query))
  if (method === "GET" && path === "/overview") return json(overview(query.get("days") === "7" ? 7 : 30))
  if ((match = path.match(/^\/sign-in\/(google|github)$/))) {
    const provider = match[1] as Provider
    linked[provider] = method === "POST"
    // The real answer is the provider's page; the mock comes straight back as if it had answered yes.
    return method === "POST" ? json({ url: "/panel/settings" }) : empty()
  }
  if (method === "GET" && path === "/managers") return json({ rows: managers, max: 5, mcpUrl: "https://mailvalet.example.com/mcp/manage" } satisfies Managers)
  if (method === "POST" && path === "/managers") {
    const id = `mgr_${managers.length + 1}_${Math.random().toString(36).slice(2, 6)}`
    const sent = body as NewManagerBody
    managers.push({ id, ...sent, agentKeys: sent.agentKeys ?? false, createdAt: now(), lastCallAt: null })
    return json({ id, key: `mvm_${crypto.randomUUID().replaceAll("-", "")}` })
  }
  if (method === "DELETE" && (match = path.match(/^\/managers\/([^/]+)$/))) {
    const index = managers.findIndex((one) => one.id === match![1])
    if (index < 0) return gone()
    managers.splice(index, 1)
    return empty()
  }
  if (method === "POST" && path === "/pause") {
    paused = (body as { paused: boolean }).paused
    return empty()
  }
  if (method === "POST" && path === "/delete-account") return empty()
  return gone()
}

const real = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href)
  if (!url.pathname.startsWith("/api/panel/")) return real(input, init)
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
  return answer(init?.method ?? "GET", url.pathname.slice("/api/panel".length), url.searchParams, body)
}
