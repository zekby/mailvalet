import type { ActivityView, Overview, OverviewDays, Ranked, Shield, ShieldKind } from "../../../src/panel/types.ts"
import { activity } from "./mock-activity.ts"
import { agents, asks, DAY, mailboxes, now } from "./mock-data.ts"

const dayOf = (time: number) => Math.floor(time / DAY)
const sent = (row: ActivityView) => row.outcome === "done" && row.detail?.sent === true

function shieldCounts(rows: ActivityView[]): Shield {
  const shield: Shield = {}
  for (const row of rows) {
    if (!row.detail?.shield) continue
    for (const [kind, n] of Object.entries(row.detail.shield) as [ShieldKind, number | undefined][]) {
      if (n) shield[kind] = (shield[kind] ?? 0) + n
    }
  }
  return shield
}
function totals(rows: ActivityView[], key: "tool" | "clientId" | "mailboxId") {
  const calls = new Map<string, number>()
  for (const row of rows) {
    const name = row[key]
    if (name) calls.set(name, (calls.get(name) ?? 0) + 1)
  }
  return [...calls].sort((a, b) => b[1] - a[1])
}

function ranked(rows: ActivityView[], key: "clientId" | "mailboxId"): Ranked[] {
  return totals(rows, key).slice(0, 5).map(([id, calls]) => {
    const name = key === "clientId" ? agents.find((agent) => agent.clientId === id)?.name : mailboxes.find((box) => box.id === id)?.address
    return { id, calls, name: name ?? (key === "clientId" ? "Removed agent" : "Removed mailbox"), here: !!name }
  })
}

export function overview(days: OverviewDays): Overview {
  const first = dayOf(now()) + 1 - days
  const rows = activity.filter((row) => dayOf(row.at) >= first)
  const ended = { done: 0, refused: 0, failed: 0, asked: 0 }
  for (const row of rows) ended[row.outcome]++
  const byDay = Array.from({ length: days }, (_, index) => {
    const day = first + index
    const calls = rows.filter((row) => dayOf(row.at) === day)
    return {
      day: new Date(day * DAY * 1000).toISOString().slice(0, 10),
      calls: calls.length,
      sent: calls.filter(sent).length,
      refused: calls.filter((row) => row.outcome === "refused").length,
      agents: new Set(calls.map((row) => row.clientId)).size,
    }
  })
  const waiting = asks.filter((ask) => ask.state === "waiting").map((ask) => ask.createdAt)
  return {
    days,
    byDay,
    ended,
    ms: rows.length ? Math.round(rows.reduce((total, row) => total + (row.ms ?? 0), 0) / rows.length) : null,
    waitingSince: waiting.length > 0 ? Math.min(...waiting) : null,
    agents: ranked(rows, "clientId"),
    mailboxes: ranked(rows, "mailboxId"),
    tools: totals(rows, "tool").map(([tool, calls]) => ({ tool, calls })),
    latest: activity.slice(0, 5),
    shield: shieldCounts(rows),
  }
}
