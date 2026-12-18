// The rows of the agents list and the way to its other pages.
import { ChevronRightIcon } from "lucide-react"
import { Link } from "react-router"
import { cn } from "cn"
import { LevelBadge, LiveDot } from "@/components/bits"
import { AgentFace } from "@/components/face"
import { Week } from "@/components/overview/overview-charts"
import { Pager } from "@/components/list-bits"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { count, many } from "@/lib/numbers"
import { isLive, relative } from "@/lib/time"
import type { AgentRow, AgentsPage } from "../../../../src/panel/types.ts"

/** `waiting`: the rows shown are of the choice before, while the new ones load. */
export function AgentsTable({ page, waiting, clear, toPage }: { page: AgentsPage; waiting: boolean; clear: () => void; toPage: (page: number) => void }) {
  if (page.rows.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No matching agents</EmptyTitle>
          <EmptyDescription>Try another name or clear your filters.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={clear}>
            Show every agent
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  return (
    <div className={cn("flex flex-col gap-4 transition-opacity", waiting && "opacity-60")}>
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className={cn(columns, "border-b bg-muted/40 py-3 text-xs font-medium text-muted-foreground max-md:hidden")}>
          <span>Agent</span><span>Mailbox permissions</span><span>Calls · 7 days</span><span>Last call</span>
        </div>
        <ul className="divide-y">{page.rows.map((row) => <AgentLine key={row.clientId} row={row} />)}</ul>
      </div>
      <Pager page={page.page} size={page.size} shown={page.rows.length} total={page.total} toPage={toPage} />
    </div>
  )
}

const columns = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.15fr)_6.75rem_7.5rem_1rem] lg:px-6"

function AgentLine({ row }: { row: AgentRow }) {
  const activity = row.lastCallAt ? relative(row.lastCallAt) : "No calls yet"
  const active = isLive(row.lastCallAt)
  const calls = row.calls.reduce((sum, day) => sum + day, 0)
  return (
    <li>
      <Link to={`/panel/agents/${encodeURIComponent(row.clientId)}`}
        className={cn(columns, "group py-4 text-sm hover:bg-accent/50 focus-visible:-outline-offset-2")}>
        <div className="flex items-center gap-3">
          <AgentFace name={row.name} keyed={row.keyed} className="size-9" />
          <div className="min-w-0">
            <p className="font-semibold wrap-anywhere group-hover:text-primary">{row.name}</p>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
              {row.keyed ? "API key" : "App sign-in"} · {many(row.mailboxes, "mailbox", "mailboxes")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 max-md:col-span-2 max-md:pl-12">
          {row.automatic > 0 && <LevelBadge level="full" amount={row.automatic} />}
          {row.approval > 0 && <LevelBadge level="ask" amount={row.approval} />}
          {!row.approval && !row.automatic && <LevelBadge level={row.top ?? "none"} />}
        </div>
        <div className="flex items-center gap-2 tabular-nums max-md:hidden"><Week calls={row.calls} />{count(calls)}</div>
        <span className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground max-md:col-start-2 max-md:row-start-1 max-md:text-xs">
          {active && <LiveDot />}{activity}
        </span>
        <ChevronRightIcon className="size-4 text-muted-foreground group-hover:text-primary max-md:hidden" />
      </Link>
    </li>
  )
}
