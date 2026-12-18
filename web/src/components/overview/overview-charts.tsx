// The Overview's drawings: calls by day, and ranked bars. The charts are Recharts through ui/chart.
import { Link } from "react-router"
import { cn } from "cn"
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { count } from "@/lib/numbers"
import { longDay, shortDay } from "@/lib/time"
import type { DayCount } from "../../../../src/panel/types.ts"

/** The last seven daily totals, with today on the right. */
export function Week({ calls }: { calls: number[] }) {
  if (!calls.some(Boolean)) return null
  const data = calls.map((value, i) => ({ value, fill: i === calls.length - 1 ? "var(--primary)" : "color-mix(in srgb, var(--primary) 50%, var(--card))" }))
  const days = calls.join(", ")
  return (
    <div className="hidden xl:inline-flex" title={`Daily calls, oldest first · ${days}`}>
      <span className="sr-only">Daily calls, oldest first · {days}</span>
      <BarChart aria-hidden width={50} height={22} data={data} accessibilityLayer={false} margin={{ top: 1, right: 0, bottom: 0, left: 0 }}>
        <Bar isAnimationActive={false} dataKey="value" radius={[2, 2, 0, 0]} maxBarSize={5} />
      </BarChart>
    </div>
  )
}

const CALLS = { calls: { label: "Calls", color: "var(--primary)" } } satisfies ChartConfig

/** One column a day. The table below it says the same to a screen reader. */
export function DailyCalls({ byDay, className }: { byDay: Pick<DayCount, "day" | "calls">[]; className?: string }) {
  return (
    <>
      <ChartContainer config={CALLS} className={cn("aspect-auto h-52 w-full", className)}>
        <BarChart accessibilityLayer data={byDay} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis tick={{ fill: "var(--muted-foreground)" }} dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={28} tickFormatter={(day) => shortDay(String(day))} />
          <YAxis tick={{ fill: "var(--muted-foreground)" }} width="auto" tickLine={false} axisLine={false} tickMargin={4} allowDecimals={false} tickCount={4} tickFormatter={(calls) => count(Number(calls))} />
          <ChartTooltip content={<ChartTooltipContent labelFormatter={(day) => longDay(String(day))} />} />
          <Bar isAnimationActive={false} dataKey="calls" fill="var(--color-calls)" radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ChartContainer>
      <table className="sr-only">
        <caption>Calls by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Calls</th>
          </tr>
        </thead>
        <tbody>
          {byDay.map((day) => (
            <tr key={day.day}>
              <th scope="row">{longDay(day.day)}</th>
              <td>{day.calls}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

/** `face`: what is drawn before the name. */
export type RankRow = { key: string; name: string; calls: number; to?: string; face?: React.ReactNode }

/** The share of the row a bar keeps when its count is tiny beside the first, so it still shows. */
const BAR_MIN = 0.015

/** Rows with a bar each, the longest for the first. `rows` come ordered; `empty` shows with none. */
export function RankList({ rows, empty }: { rows: RankRow[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>
  const most = Math.max(...rows.map((row) => row.calls), 1)
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-sm">
            {row.face}
            {row.to ? (
              <Link to={row.to} className="truncate rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                {row.name}
              </Link>
            ) : (
              <span className="truncate">{row.name}</span>
            )}
            <span className="ml-auto shrink-0 pl-1 text-muted-foreground tabular-nums">{count(row.calls)}</span>
          </div>
          <div aria-hidden="true" className="h-1 rounded-full bg-muted"><div className="h-full rounded-full bg-primary/75" style={{ width: `${Math.max(BAR_MIN, row.calls / most) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}
