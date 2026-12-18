// One call of an agent or a manager as a row, and the words for what it did and how it ended. The activity list and the Overview show it.
import { cn } from "cn"
import { ChevronDownIcon } from "lucide-react"
import { Link } from "react-router"
import { AgentFace } from "@/components/face"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { LEVEL_COPY } from "@/lib/levels"
import { SHIELD_ROW } from "@/lib/shield"
import { clock, relative, when } from "@/lib/time"
import type { ActivityView as Row, Detail, Outcome, Shield, ShieldKind } from "../../../src/panel/types.ts"

/** What a manager did on the panel (src/manage/registry.ts). */
const MANAGER_WORDS: Record<string, string> = {
  list_agents: "Agent list",
  list_connected_mailboxes: "Connected mailboxes",
  list_access: "Permission lookup",
  list_sends: "Approval history",
  list_activity: "Activity lookup",
  create_agent: "Create agent",
  update_agent: "Update agent",
  set_access: "Change access",
  remove_agent: "Remove agent",
  decline_send: "Decline request",
  pause_agents: "Pause agents",
}

export const TOOL_WORDS: Record<string, string> = {
  list_mailboxes: "Mailbox list",
  search_mail: "Email search",
  read_mail: "Read email",
  get_attachment: "Read attachment",
  get_code: "Sign-in code lookup",
  draft_mail: "Draft email",
  send_mail: "Send request",
  organize_mail: "Organize mail",
  "mail.received": "New mail check",
  "mail.received.webhook": "New mail notification",
  ...MANAGER_WORDS,
}

export const OUTCOME_COPY = {
  done: { label: "Completed", style: "text-success" },
  asked: { label: "Requested", style: "text-primary" },
  refused: { label: "Blocked", style: "text-warning" },
  failed: { label: "Failed", style: "text-destructive" },
} satisfies Record<Outcome, { label: string; style: string }>

function actionOf(row: Row) {
  if (row.tool !== "send_mail") return TOOL_WORDS[row.tool] ?? row.tool
  if (row.outcome === "asked") return "Approval requested"
  if (row.outcome === "done" && row.detail?.sent) return "Email sent"
  if (row.outcome === "done") return "Send request or status check"
  return "Send request"
}

const LEVEL_LABELS: Record<string, { label: string }> = LEVEL_COPY

/** What the call kept back or took out, as "2 sign-in emails kept back". A refusal says why in its note. */
function shieldParts(shield: Shield | undefined): string[] {
  return Object.entries(shield ?? {}).flatMap(([kind, n]) => {
    const words = SHIELD_ROW[kind as ShieldKind]
    return words && n ? [`${n} ${n === 1 ? words[0] : words[1]}`] : []
  })
}

/** `about`: of a manager's call, the agent it changed. */
function detailOf(detail: Detail | null, about: string | undefined): string | null {
  if (!detail) return null
  const parts: string[] = []
  if (about) parts.push(about)
  if (detail.access) parts.push(LEVEL_LABELS[detail.access]?.label ?? detail.access)
  if (detail.count !== undefined) parts.push(detail.count === 1 ? "1 email" : `${detail.count} emails`)
  else if (detail.mails?.length) parts.push(detail.mails.length === 1 ? "1 email" : `${detail.mails.length} emails`)
  if (detail.refused) parts.push(`${detail.refused} refused`)
  parts.push(...shieldParts(detail.shield))
  return parts.length > 0 ? parts.join(", ") : null
}

function Time({ at, day, compact }: { at: number; day: string; compact: boolean }) {
  return (
    <time dateTime={new Date(at * 1000).toISOString()} title={when(at)} className="text-xs text-muted-foreground tabular-nums" aria-label={`${day}, ${clock(at)}`}>
      {compact ? relative(at) : clock(at)}
    </time>
  )
}

function Ended({ row }: { row: Row }) {
  const outcome = OUTCOME_COPY[row.outcome]
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap", outcome.style)}>
      <span className="size-1.5 rounded-full bg-current" />
      {outcome.label}
    </span>
  )
}

export function CallRow({ row, day, compact = false }: { row: Row; day: string; compact?: boolean }) {
  return compact ? <ShortRow row={row} day={day} /> : <FullRow row={row} day={day} />
}

/** The Overview's row: who, what and when, a link to that agent's activity. */
function ShortRow({ row, day }: { row: Row; day: string }) {
  return (
    <li className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-b py-3.5 text-sm last:border-b-0 hover:bg-muted/50">
      <AgentFace name={row.agent} />
      <div className="min-w-0">
        <div className="truncate font-[550]" title={row.agent}>{row.agent}</div>
        <div className="truncate text-[0.8125rem] text-muted-foreground">{actionOf(row)}</div>
      </div>
      <div className="flex flex-col items-end gap-0.5">
        <Ended row={row} />
        <Time at={row.at} day={day} compact />
      </div>
      <Link to={`/panel/activity?agent=${encodeURIComponent(row.clientId)}`} className="absolute inset-0 rounded-md focus-visible:outline-primary" aria-label={`Activity for ${row.agent}, ${actionOf(row)}, ${when(row.at)}`} />
    </li>
  )
}

const FULL_ROW = cn(
  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b py-3.5 text-sm last:border-b-0",
  "sm:grid-cols-[3rem_auto_minmax(0,1.4fr)_minmax(0,1fr)_4.5rem_6rem_2.25rem] sm:gap-x-4 sm:px-3 sm:hover:bg-card"
)

/** The activity list's row: time, who and what, the mailbox, how long it took and how it ended, each in its own column. A note opens under it. */
function FullRow({ row, day }: { row: Row; day: string }) {
  const detail = detailOf(row.detail, row.about)
  const cells = (
    <>
      <div className="max-sm:hidden"><Time at={row.at} day={day} compact={false} /></div>
      <AgentFace name={row.agent} />
      <div className="min-w-0">
        <div className="truncate font-[550]" title={row.agent}>{row.agent}</div>
        <div className="text-[0.8125rem] wrap-anywhere text-muted-foreground">{actionOf(row)}{detail ? " · " + detail : ""}</div>
      </div>
      <div className="min-w-0 truncate text-[0.8125rem] text-muted-foreground max-sm:col-start-2 max-sm:row-start-2" title={row.mailbox ?? undefined}>{row.mailbox}</div>
      <div className="text-right text-xs text-muted-foreground tabular-nums max-sm:hidden">{row.ms === null ? null : `${row.ms} ms`}</div>
      <div className="flex flex-col items-end gap-0.5 max-sm:col-start-3 max-sm:row-start-1">
        <Ended row={row} />
        <div className="sm:hidden"><Time at={row.at} day={day} compact={false} /></div>
      </div>
    </>
  )
  if (!row.note) return <li className={FULL_ROW}>{cells}</li>
  return (
    <Collapsible render={<li />} className={FULL_ROW}>
      {cells}
      <CollapsibleTrigger
        render={<Button variant="ghost" size="icon-sm" />}
        aria-label="Details"
        className="justify-self-end max-sm:col-start-3 max-sm:row-start-2 max-sm:-my-2 [&[data-panel-open]>svg]:rotate-180"
      >
        <ChevronDownIcon />
      </CollapsibleTrigger>
      <CollapsibleContent className="col-[2/-1] mt-1.5 rounded-lg bg-muted px-3 py-2 text-[0.8125rem] leading-relaxed wrap-anywhere text-muted-foreground sm:col-[3/-1]">
        {row.note}
      </CollapsibleContent>
    </Collapsible>
  )
}
