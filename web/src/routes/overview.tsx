import { ArrowRightIcon, ChevronRightIcon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { CallRow, OUTCOME_COPY, TOOL_WORDS } from "@/components/call-row"
import { FirstCall } from "@/components/first-call"
import { AgentFace, MailboxFace } from "@/components/face"
import { DailyCalls, RankList } from "@/components/overview/overview-charts"
import { Attention, FirstSteps, InboxStatus, Today } from "@/components/overview/overview-notices"
import { ShieldCard } from "@/components/overview/shield-card"
import { PageHeader } from "@/components/shell"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { count, many, share } from "@/lib/numbers"
import { useOverview, usePanelState } from "@/lib/queries"
import { dayOf } from "@/lib/time"
import type { Outcome, Overview, OverviewDays } from "../../../src/panel/types.ts"

const DAYS: readonly OverviewDays[] = [7, 30]
const OUTCOMES: readonly Outcome[] = ["done", "asked", "refused", "failed"]

export function OverviewView() {
  const state = usePanelState()
  const [days, setDays] = useState<OverviewDays>(30)
  const overview = useOverview(days)
  if (state.isError) return <LoadError error={state.error} retry={() => state.refetch()} />
  if (state.isPending) return <ListSkeleton />
  const setup = !state.data.counts.granted
  const waiting = state.data.waiting > 0
  const report = overview.data
  const calls = report?.byDay.reduce((sum, day) => sum + day.calls, 0) ?? 0
  return (
    <>
      {setup ? null : <PageHeader title="Overview" actions={report && <Today state={state.data} today={report.byDay.at(-1)} />} />}
      <div className="flex flex-col gap-5 sm:gap-6">
        {waiting || (!setup && !!calls) ? <InboxStatus state={state.data} waitingSince={report?.waitingSince ?? null} /> : null}
        <Attention state={state.data} />
        {setup ? <FirstSteps state={state.data} /> : null}
        {overview.isError ? <LoadError error={overview.error} retry={() => overview.refetch()} /> :
          !report ? setup ? null : <ListSkeleton /> :
          !calls && days === 30 && !waiting && !report.latest.length && !state.data.paused && !state.data.counts.broken ? (setup ? null : <FirstCall />) : (
            <>
              <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr] lg:gap-6">
                <Card aria-busy={overview.isPlaceholderData}>
                  <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle>Tool calls</CardTitle>
                    <ToggleGroup variant="choice" size="sm" spacing={0} aria-label="Reporting period" value={[String(days)]}
                      onValueChange={(next: string[]) => setDays(DAYS.find((one) => String(one) === next[0]) ?? days)}>
                      {DAYS.map((one) => <ToggleGroupItem key={one} value={String(one)}>{one} days</ToggleGroupItem>)}
                    </ToggleGroup>
                  </CardHeader>
                  <CardContent>
                    {calls > 0 ? <Period overview={report} calls={calls} /> : (
                      <div className="space-y-2 py-4">
                        <h3 className="font-semibold">No calls in the last {report.days} days</h3>
                        <p className="leading-relaxed text-muted-foreground">Check the agent’s permissions, then try a request in your AI app. Its first call will appear here.</p>
                        <Link className="text-link" to="/panel/agents">Review agents <ArrowRightIcon className="size-4" /></Link>
                      </div>
                    )}
                  </CardContent>
                </Card>
                <Card className="gap-2">
                  <CardHeader className="flex items-center justify-between">
                    <CardTitle>Recent activity</CardTitle>
                    <Link className="text-link" to="/panel/activity">View all <ArrowRightIcon className="size-4" /></Link>
                  </CardHeader>
                  <CardContent className="-mb-3 flex flex-1 flex-col">
                    <ol className="flex flex-1 flex-col justify-between">{report.latest.slice(0, 5).map((row) => <CallRow key={row.id} row={row} day={dayOf(row.at)} compact />)}</ol>
                    {!report.latest.length && <p className="py-4 leading-relaxed text-muted-foreground">When agents use a tool, you’ll see the result here. Email content stays in your mailbox.</p>}
                  </CardContent>
                </Card>
              </div>
              {!!calls && <ShieldCard shield={report.shield} days={report.days} />}
              {!!calls && <Rankings overview={report} />}
            </>
          )}
      </div>
    </>
  )
}

function Period({ overview, calls }: { overview: Overview; calls: number }) {
  const sent = overview.byDay.reduce((sum, day) => sum + day.sent, 0)
  return (
    <>
      <div className="mb-5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-muted-foreground">
        <p className="text-base"><strong className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">{count(calls)}</strong> calls</p>
        <span>· {many(sent, "email")} sent</span>
      </div>
      <DailyCalls byDay={overview.byDay} className="h-42 sm:h-48" />
      <div className="mt-5 grid grid-cols-2 gap-4 border-t pt-4 sm:grid-cols-4">
        {OUTCOMES.map((outcome) => (
          <Link key={outcome} className="group text-[0.8125rem] text-muted-foreground" to={`/panel/activity?outcome=${outcome}`}>
            <span className="group-hover:text-primary group-hover:underline">{OUTCOME_COPY[outcome].label}</span>
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-xs tabular-nums">
              <strong className="text-lg font-semibold text-foreground">{count(overview.ended[outcome])}</strong>
              {share(overview.ended[outcome], calls)}
            </p>
          </Link>
        ))}
      </div>
    </>
  )
}

function Rankings({ overview }: { overview: Overview }) {
  return (
    <section className="mt-3">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-1">
        <h2 className="section-title">Calls in the last {overview.days} days</h2>
        {overview.ms !== null ? <p className="text-sm text-muted-foreground">Average response time · {count(overview.ms)} ms</p> : null}
      </div>
      <div className="grid gap-8 border-t pt-5 md:grid-cols-3 md:gap-10">
        <div className="space-y-4">
          <h3><Link className="text-link" to="/panel/agents">Agents <ChevronRightIcon className="size-4" /></Link></h3>
          <RankList empty="No agent calls." rows={overview.agents.map((agent) => ({ key: agent.id, name: agent.name, calls: agent.calls, face: <AgentFace name={agent.name} size="sm" />, to: agent.here ? `/panel/agents/${encodeURIComponent(agent.id)}` : undefined }))} />
        </div>
        <div className="space-y-4">
          <h3><Link className="text-link" to="/panel/mailboxes">Mailboxes <ChevronRightIcon className="size-4" /></Link></h3>
          <RankList empty="No calls to mailboxes." rows={overview.mailboxes.map((box) => ({ key: box.id, name: box.name, calls: box.calls, face: <MailboxFace address={box.name} server={null} size="sm" />, to: `/panel/activity?mailbox=${encodeURIComponent(box.id)}` }))} />
        </div>
        <div className="space-y-4">
          <h3 className="font-medium">Tools and events</h3>
          <RankList empty="No tools used." rows={overview.tools.map((row) => ({ key: row.tool, name: TOOL_WORDS[row.tool] ?? row.tool, calls: row.calls, to: `/panel/activity?tool=${encodeURIComponent(row.tool)}` }))} />
        </div>
      </div>
    </section>
  )
}
