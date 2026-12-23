// The lists of `bun run dev:mock`, searched, narrowed and paged as the Worker does it (src/panel/), over the made-up data.
import type { ActivityCounts, ActivityView, AgentPage, AgentRow, AgentsPage, AsksOnly, AsksPage, Counts, GrantPage, GrantRow, GrantsPage, MailboxesPage, MailboxRow, Named, Outcome, ShieldKind } from "../../../src/panel/types.ts"
import { lastDays } from "../../../src/panel/queries/days.ts"
import { activity, reachedLately, weekOf } from "./mock-activity.ts"
import { agents, asks, limits, mailboxes, type MockAgent, now, studio } from "./mock-data.ts"

const LEVEL_ORDER = ["codes", "read", "draft", "ask", "full"] as const
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)
const holds = (text: string, q: string | null): boolean => text.toLowerCase().includes((q ?? "").toLowerCase())
/** The page a query asks for of `all`, or the last one when that is past the end, as the Worker answers it. */
function cut<Row>(all: Row[], query: URLSearchParams, size: number): { rows: Row[]; page: number; size: number } {
  const page = Math.min(Number(query.get("page")) || 1, Math.max(1, Math.ceil(all.length / size)))
  return { rows: all.slice((page - 1) * size, page * size), page, size }
}

/** The key of `fits` a query names; "all" for anything else. */
const onlyOf = <Key extends string>(fits: Record<Key | "all", unknown>, asked: string | null): Key | "all" => (asked !== null && asked in fits ? (asked as Key) : "all")

const lastCall = (agent: MockAgent) => activity.find((row) => row.clientId === agent.clientId)?.at ?? agent.lastCallAt

const rowOf = (agent: MockAgent): AgentRow => ({
  clientId: agent.clientId,
  name: agent.name,
  keyed: agent.keyed,
  lastCallAt: lastCall(agent),
  mailboxes: agent.grants.length,
  approval: agent.grants.filter((grant) => grant.level === "ask").length,
  automatic: agent.grants.filter((grant) => grant.level === "full").length,
  top: LEVEL_ORDER.findLast((level) => agent.grants.some((grant) => grant.level === level)) ?? null,
  calls: studio ? weekOf("clientId", agent.clientId) : agent.calls,
})

export function agentsPage(query: URLSearchParams): AgentsPage {
  const found = agents.map(rowOf).filter((row) => holds(row.name, query.get("q")))
  const fits = {
    all: () => true,
    active: (row: AgentRow) => (row.calls.at(-1) ?? 0) > 0,
    approval: (row: AgentRow) => row.approval > 0,
    automatic: (row: AgentRow) => row.automatic > 0,
    none: (row: AgentRow) => row.mailboxes === 0,
    quiet: (row: AgentRow) => row.lastCallAt === null,
  }
  const sort = query.get("sort")
  const rows = found.filter(fits[onlyOf(fits, query.get("only"))]).sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "latest" ? (b.lastCallAt ?? 0) - (a.lastCallAt ?? 0) : sum(b.calls) - sum(a.calls)))
  return { ...cut(rows, query, 25), total: rows.length, counts: { all: found.length, active: found.filter(fits.active).length, approval: found.filter(fits.approval).length, automatic: found.filter(fits.automatic).length, none: found.filter(fits.none).length, quiet: found.filter(fits.quiet).length } }
}

export function mailboxesPage(query: URLSearchParams): MailboxesPage {
  const found = mailboxes
    .map((box, index): MailboxRow => {
      const held = agents.filter((agent) => agent.grants.some((grant) => grant.mailboxId === box.id))
      const calls = studio ? weekOf("mailboxId", box.id) : Array.from({ length: 7 }, (_, day) => (box.problem ? 0 : (index * 17 + day * 23) % 80))
      return { ...box, agents: held.length, faces: held.slice(0, 3).map(({ clientId, name, keyed }) => ({ clientId, name, keyed })), inboxes: 0, calls, outreach: limits.get(box.id) ?? {}, reached: reachedLately(box.id) }
    })
    .filter((row) => holds(row.address, query.get("q")))
  const fits = { all: () => true, broken: (row: MailboxRow) => row.problem !== null, unused: (row: MailboxRow) => row.agents === 0 }
  const sort = query.get("sort")
  const rows = found.filter(fits[onlyOf(fits, query.get("only"))]).sort((a, b) => (sort === "name" ? a.address.localeCompare(b.address) : sort === "newest" ? b.createdAt - a.createdAt : sum(b.calls) - sum(a.calls)))
  return { ...cut(rows, query, 25), total: rows.length, counts: { all: found.length, broken: found.filter(fits.broken).length, unused: found.filter(fits.unused).length } }
}

export function names(kind: string, query: URLSearchParams): Named[] {
  const held = agents.find((agent) => agent.clientId === query.get("without"))?.grants.map((grant) => grant.mailboxId) ?? []
  const all: Named[] = kind === "agents" ? agents.map((agent) => ({ id: agent.clientId, name: agent.name })) : mailboxes.filter((box) => !held.includes(box.id)).map((box) => ({ id: box.id, name: box.address }))
  return all
    .filter((one) => holds(one.name, query.get("q")) && (!query.get("id") || one.id === query.get("id")))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 20)
}

export function agentPage(clientId: string, zone: string): AgentPage | null {
  const agent = agents.find((one) => one.clientId === clientId)
  if (!agent) return null
  const calls = activity.filter((row) => row.clientId === clientId)
  return {
    clientId, name: agent.name, keyed: agent.keyed, mailboxes: agent.grants.length,
    lastCallAt: lastCall(agent), days: 30, calls: calls.length,
    today: calls.filter((row) => row.at >= lastDays(now(), zone, 1).today).length,
    sent: calls.filter((row) => row.detail?.sent && row.outcome === "done").length,
    refused: calls.filter((row) => row.outcome === "refused").length, latest: calls.slice(0, 5),
  }
}

export function grantsPage(clientId: string, query: URLSearchParams): GrantsPage {
  const held = agents.find((agent) => agent.clientId === clientId)?.grants ?? []
  const rows = held
    .flatMap((grant): GrantRow[] => {
      const box = mailboxes.find((one) => one.id === grant.mailboxId)
      return box ? [{ ...grant, address: box.address, server: box.server, problem: box.problem, effective: grant.level }] : []
    })
    .filter((row) => holds(row.address, query.get("q")))
    .sort((a, b) => a.address.localeCompare(b.address))
  return { ...cut(rows, query, 10), total: rows.length }
}

export function grantPage(clientId: string, mailboxId: string): GrantPage | null {
  const agent = agents.find((one) => one.clientId === clientId)
  const mailbox = mailboxes.find((one) => one.id === mailboxId)
  if (!agent || !mailbox) return null
  return { agent: { clientId, name: agent.name, keyed: agent.keyed, mailboxes: agent.grants.length }, mailbox, grant: agent.grants.find((grant) => grant.mailboxId === mailboxId) ?? null }
}

export function asksPage(query: URLSearchParams): AsksPage {
  const chosen = asks.filter((ask) => (!query.get("agent") || ask.clientId === query.get("agent")) && (!query.get("mailbox") || ask.mailboxId === query.get("mailbox")))
  const kinds: Record<AsksOnly, (state: string) => boolean> = { waiting: (state) => state === "waiting", sent: (state) => state === "sent" || state === "running", declined: (state) => state === "declined", failed: (state) => state === "failed" }
  const of = (only: AsksOnly) => chosen.filter((ask) => kinds[only](ask.state))
  const asked = query.get("only")
  const only: AsksOnly = asked !== null && asked in kinds ? (asked as AsksOnly) : "waiting"
  const rows = of(only).sort((a, b) => (only === "waiting" ? a.createdAt - b.createdAt : (b.decidedAt ?? 0) - (a.decidedAt ?? 0)))
  return { ...cut(rows, query, only === "waiting" ? 10 : 25), total: rows.length, counts: { waiting: of("waiting").length, sent: of("sent").length, declined: of("declined").length, failed: of("failed").length } }
}

/** The calls of the query's agent, mailbox, tool and shield kind; of its outcome too with `ended`. */
export function callsOf(query: URLSearchParams, ended: boolean): ActivityView[] {
  const fits = (asked: string | null, value: string | null) => !asked || asked === value
  const shield = query.get("shield") as ShieldKind | null
  return activity.filter((row) => fits(query.get("agent"), row.clientId) && fits(query.get("mailbox"), row.mailboxId) && fits(query.get("tool"), row.tool) && (!shield || row.detail?.shield?.[shield] !== undefined) && (!ended || fits(query.get("outcome"), row.outcome)))
}

export function activityCounts(query: URLSearchParams): ActivityCounts {
  const days = lastDays(now(), query.get("zone") ?? "UTC", 30)
  // As dayIndex in src/panel/queries/days.ts: the day whose start is the last one at or before the call.
  const dayOf = (at: number): number => days.starts.filter((start) => start <= at).length - 1
  const drawn = callsOf(query, true)
  const count = (outcome: Outcome): number => callsOf(query, false).filter((row) => row.outcome === outcome).length
  return {
    byDay: days.dates.map((day, index) => ({ day, calls: drawn.filter((row) => dayOf(row.at) === index).length })),
    ended: { done: count("done"), refused: count("refused"), failed: count("failed"), asked: count("asked") },
  }
}

export function counts(): Counts {
  const broken = mailboxes.filter((box) => box.problem !== null).map((box) => box.id)
  return {
    mailboxes: mailboxes.length,
    broken: broken.length,
    agents: agents.length,
    keyAgents: agents.filter((agent) => agent.keyed).length,
    granted: agents.filter((agent) => agent.grants.length > 0).length,
    cutOff: agents.filter((agent) => agent.grants.some((grant) => broken.includes(grant.mailboxId))).length,
  }
}
