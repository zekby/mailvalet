// Every tool call agents made, newest first, by day, with the counts of the choice. No subject, address or text is kept, only
// what was done. The Worker narrows the list and counts it (src/mcp/activity.ts, src/panel/queries/activity.ts).
import { ActivityIcon } from "lucide-react"
import { Fragment, useState } from "react"
import { ActivityExport } from "@/components/activity-export"
import { ListSkeleton, LoadError } from "@/components/bits"
import { CallRow, OUTCOME_COPY, TOOL_WORDS } from "@/components/call-row"
import { Chips, FilterButton, Menu, type Option } from "@/components/list-bits"
import { NamePick } from "@/components/name-pick"
import { DailyCalls } from "@/components/overview/overview-charts"
import { PageHeader } from "@/components/shell"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useListParams } from "@/lib/list-params"
import { SHIELD_LABELS } from "@/lib/shield"
import { count, many } from "@/lib/numbers"
import { useActivity, useActivityCounts, usePanelState } from "@/lib/queries"
import { dayKey, dayOf } from "@/lib/time"
import { SHIELD_KINDS } from "../../../src/core/shield.ts"
import type { ActivityCounts, ActivityFilter, Outcome, ShieldKind } from "../../../src/panel/types.ts"

const ALL = "all"

const OUTCOMES: readonly Option<Outcome | typeof ALL>[] = [{ value: ALL, label: "All" }, ...(Object.keys(OUTCOME_COPY) as Outcome[]).map((outcome) => ({ value: outcome, label: OUTCOME_COPY[outcome].label }))]
const TOOLS: readonly Option<string>[] = [{ value: ALL, label: "All tools" }, ...Object.entries(TOOL_WORDS).map(([value, label]) => ({ value, label }))]
const SHIELDS: readonly Option<ShieldKind | typeof ALL>[] = [{ value: ALL, label: "Any shield" }, ...SHIELD_KINDS.map((kind) => ({ value: kind, label: SHIELD_LABELS[kind] }))]

function askOf(params: URLSearchParams): ActivityFilter {
  return {
    agent: params.get("agent") || undefined,
    mailbox: params.get("mailbox") || undefined,
    tool: params.get("tool") || undefined,
    outcome: OUTCOMES.find((one) => one.value === params.get("outcome") && one.value !== ALL)?.value as Outcome | undefined,
    shield: SHIELD_KINDS.find((kind) => kind === params.get("shield")),
  }
}

export function ActivityView() {
  const { ask: only, change, clear } = useListParams(askOf)
  const activity = useActivity(only)
  const counts = useActivityCounts(only)
  const state = usePanelState()
  const rows = activity.data?.pages.flatMap((page) => page.rows) ?? []
  const narrowed = Object.values(only).some((value) => value !== undefined)
  const [filters, setFilters] = useState(false)
  const active = [only.agent, only.mailbox, only.tool, only.shield].filter(Boolean).length
  const callsOn = new Map(counts.data?.byDay.map((day) => [day.day, day.calls]))
  return (
    <>
      <PageHeader
        title="Activity"
        actions={<>
          <FilterButton open={filters} toggle={() => setFilters(!filters)} active={active} />
          <ActivityExport only={only} />
        </>}
      />
      <div className="mb-4 flex flex-col gap-3">
        <div id="filters" hidden={!filters} className="flex flex-wrap items-center gap-2">
          <NamePick kind="agents" label="Agent" every="Every agent" value={only.agent} onChange={(agent) => change({ agent })} />
          <NamePick kind="mailboxes" label="Mailbox" every="Every mailbox" value={only.mailbox} onChange={(mailbox) => change({ mailbox })} />
          <Menu label="What it did" picks={TOOLS} value={only.tool ?? ALL} onChange={(tool) => change({ tool: tool === ALL ? undefined : tool })} />
          <Menu label="Shield" picks={SHIELDS} value={only.shield ?? ALL} onChange={(shield) => change({ shield: shield === ALL ? undefined : shield })} />
          {narrowed ? (
            <Button variant="ghost" size="sm" onClick={clear}>
              Clear filters
            </Button>
          ) : null}
        </div>
        {counts.data ? (
          <Chips
            label="How it ended"
            picks={OUTCOMES}
            counts={{ ...counts.data.ended, all: Object.values(counts.data.ended).reduce((sum, calls) => sum + calls, 0) }}
            value={only.outcome ?? ALL}
            onChange={(outcome) => change({ outcome: outcome === ALL ? undefined : outcome })}
          />
        ) : (
          <Skeleton className="h-7 w-80 max-w-full" />
        )}
      </div>
      {activity.isPending ? (
        <ListSkeleton rows={4} />
      ) : activity.isError ? (
        <LoadError error={activity.error} retry={() => activity.refetch()} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ActivityIcon />
            </EmptyMedia>
            <EmptyTitle>{narrowed ? "No matching activity" : "No activity yet"}</EmptyTitle>
            <EmptyDescription>
              {narrowed ? "Try another filter or clear your selection." : "Agent requests, mailboxes and outcomes will appear here."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {counts.isError && <LoadError error={counts.error} retry={() => counts.refetch()} />}
          {counts.data ? <ByDay counts={counts.data} narrowed={narrowed} /> : null}
          <ol className="flex flex-col">
            {rows.map((row, index) => {
              const day = dayOf(row.at)
              const newDay = index === 0 || dayOf(rows[index - 1]!.at) !== day
              const calls = callsOn.get(dayKey(row.at))
              return (
                <Fragment key={row.id}>
                  {newDay ? (
                    <li aria-hidden="true" className="sticky top-15 z-10 lg:top-17 -mx-1 flex items-baseline justify-between gap-3 border-b bg-background px-1 py-3 text-sm font-semibold">
                      <span>{day}</span>
                      {calls === undefined ? null : <span className="text-xs font-normal tabular-nums">{many(calls, "call")}</span>}
                    </li>
                  ) : null}
                  <CallRow row={row} day={day} />
                </Fragment>
              )
            })}
          </ol>
          {activity.hasNextPage ? (
            <Button variant="outline" className="self-center" onClick={() => activity.fetchNextPage()} disabled={activity.isFetchingNextPage}>
              {activity.isFetchingNextPage ? <Spinner data-icon="inline-start" /> : null}
              Show older
            </Button>
          ) : (
            <p className="text-center text-sm text-muted-foreground">End of activity</p>
          )}
        </div>
      )}
      <p className="mt-6 text-center text-xs leading-relaxed text-muted-foreground">
        Showing the last {state.data?.limits.activityDays ?? 30} days. The log keeps no message text, subjects, or sender and recipient addresses.
      </p>
    </>
  )
}

/** The days of the choice as columns. */
function ByDay({ counts, narrowed }: { counts: ActivityCounts; narrowed: boolean }) {
  const calls = counts.byDay.reduce((sum, day) => sum + day.calls, 0)
  return (
    <Card className="gap-2 [--card-spacing:--spacing(4)]">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Calls by day</CardTitle>
        <CardDescription>
          {many(calls, "call")} {narrowed ? "matching your filters" : "in total"} · {count(counts.byDay.at(-1)?.calls ?? 0)} today
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DailyCalls byDay={counts.byDay} className="h-28" />
      </CardContent>
    </Card>
  )
}
