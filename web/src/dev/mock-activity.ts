import { allows, live, sendRefusal } from "../../../src/grants/rules.ts"
import type { ActivityView, Answered, AskView, ReachedLately } from "../../../src/panel/types.ts"
import { agents, asks, DAY, history, now, shapes, start, studio } from "./mock-data.ts"

const day = (at: number) => Math.floor(at / DAY)
const sent = (row: ActivityView) => row.outcome === "done" && row.detail?.sent === true

function requestRow(ask: AskView): ActivityView {
  const { clientId, agent, mailboxId, mailbox } = ask
  return {
    id: 0, clientId, agent, mailboxId, mailbox,
    tool: "send_mail", outcome: "asked", at: ask.createdAt,
    note: null, detail: { draft: ask.id }, ms: 184,
  }
}

function decisionRow(ask: AskView): ActivityView {
  return {
    ...requestRow(ask), at: ask.decidedAt!, ms: 700, note: ask.reason,
    outcome: ask.state === "sent" ? "done" : "failed",
    detail: { draft: ask.id, sent: ask.state === "sent" },
  }
}

// A queued send and its eventual delivery are separate entries. A decline only changes the queue.
function studioLog(): ActivityView[] {
  const rows = history.filter((row) => row.tool !== "send_mail" || row.clientId === "c_cursor")
  for (const ask of asks) {
    if (ask.createdAt < start - 30 * DAY) continue
    const request = requestRow(ask)
    rows.push(request)
    if (ask.state === "waiting") {
      rows.push({ ...request, tool: "draft_mail", outcome: "done", at: ask.createdAt - 35 })
      rows.push({ ...request, tool: "read_mail", outcome: "done", at: ask.createdAt - 80, detail: { mails: ["m1"] } })
    }
    if (ask.state === "sent" || ask.state === "failed") rows.push(decisionRow(ask))
  }
  return rows.sort((a, b) => b.at - a.at).map((row, index) => ({ ...row, id: rows.length - index }))
}

export const activity = studio ? studioLog() : [...history]

// A panel decision records the outcome but does not use another MCP call from the daily allowance.
const calls = activity.filter((row) => !row.detail?.draft || row.tool !== "send_mail" || row.outcome === "asked")
export const today = () => calls.filter((row) => day(row.at) === day(now())).length

export function weekOf(key: "clientId" | "mailboxId", id: string): number[] {
  const first = day(now()) - 6
  const counts = Array<number>(7).fill(0)
  for (const row of activity) {
    const index = day(row.at) - first
    if (row[key] === id && index >= 0 && index < counts.length) counts[index]++
  }
  return counts
}

function refusal(ask: AskView, at: number): string | null {
  const agent = agents.find((item) => item.clientId === ask.clientId)
  const grant = agent?.grants.find((item) => item.mailboxId === ask.mailboxId)
  if (!grant || !live(grant.expiresAt, at) || !allows(grant.level, grant.rules, "send")) return "This agent no longer has permission to send."
  if (!ask.mail) return "The draft is unavailable."
  const { from, to, cc, bcc } = ask.mail
  const recipients = [...to, ...cc, ...bcc]
  const used = activity.filter((row) => row.clientId === ask.clientId && row.mailboxId === ask.mailboxId && row.at > at - DAY && sent(row)).length
  // Every example draft replies to participants of the original conversation.
  return sendRefusal(grant.rules, { from, recipients, answered: { people: recipients, received: true } }, shapes[ask.mailboxId]?.addresses ?? [], used)?.message ?? null
}

export function decide(ask: AskView, yes: boolean): Answered {
  ask.decidedAt = now()
  ask.reason = yes ? refusal(ask, ask.decidedAt) : null
  ask.state = !yes ? "declined" : ask.reason ? "failed" : "sent"
  ask.mail = null
  if (yes) activity.unshift({ ...decisionRow(ask), id: (activity[0]?.id ?? 0) + 1 })
  return { state: ask.state, reason: ask.reason }
}

/** The people a mailbox reached by outreach lately. */
export const reachedLately = (id: string): ReachedLately => (id === "mb_work" ? { day: 12, hour: 2 } : { day: 0, hour: 0 })
