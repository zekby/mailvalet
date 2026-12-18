// One of the person's own domains on the Domains page: its three states as bars, how its mail comes in and goes out, what needs the
// person now, a check of its DNS, and the way to its own page.
import { ArrowRightIcon, CheckIcon, HourglassIcon, RefreshCwIcon, TriangleAlertIcon, UnlinkIcon } from "lucide-react"
import { Link } from "react-router"
import { cn } from "cn"
import { RouteBar, TEXT, TONE_ICON } from "@/components/domains/marks"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useVerifyDomain } from "@/lib/domain-queries"
import { carrierLabel, OUTCOME, OWNERSHIP, PROVIDER, receivingState, sendingState, type Tone } from "@/lib/domain-words"
import { many } from "@/lib/numbers"
import { relative, when } from "@/lib/time"
import type { DomainRow } from "../../../../src/panel/types.ts"

const STAMP: Record<Exclude<Tone, "idle">, { icon: typeof CheckIcon; className: string }> = {
  ok: { icon: CheckIcon, className: "bg-seal text-primary" },
  wait: { icon: HourglassIcon, className: "bg-warning/16 text-warning" },
  bad: { icon: UnlinkIcon, className: "bg-destructive/13 text-destructive" },
}

const STRIP: Record<Exclude<Tone, "idle">, string> = {
  ok: "border-success/28 bg-success/8",
  wait: "border-warning/30 bg-warning/8",
  bad: "border-destructive/28 bg-destructive/7",
}

/** A small note inside a card: what a check found, or what needs the person. */
function Strip({ tone, icon: Icon, children }: { tone: Exclude<Tone, "idle">; icon: typeof CheckIcon; children: React.ReactNode }) {
  return (
    <div role="status" className={cn("flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-[0.8125rem] leading-relaxed", STRIP[tone])}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", TEXT[tone])} />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** The stamp in a card's corner: the domain's proof at a glance. */
function Stamp({ row }: { row: DomainRow }) {
  const own = OWNERSHIP[row.ownership]
  const stamp = STAMP[own.tone === "idle" ? "wait" : own.tone]
  return (
    <span role="img" aria-label={own.label} className={cn("stamp-edge relative grid h-13 w-11.5 shrink-0 rotate-4 place-items-center", stamp.className)}>
      <span aria-hidden="true" className="absolute inset-1.5 rounded-[2px] border border-current opacity-35" />
      <stamp.icon className="size-5" />
    </span>
  )
}

export function DomainCard({ row }: { row: DomainRow }) {
  const verify = useVerifyDomain()
  const found = verify.data ? OUTCOME[verify.data.outcome] : null
  const check = () =>
    verify.mutate(row.id, { onError: (error) => toast.add({ type: "error", title: `${row.name} was not checked`, description: saidOf(error) }) })
  const page = `/panel/domains/${row.id}`
  const foot =
    row.ownership === "pending"
      ? `Waiting for the TXT record · Added ${relative(row.createdAt)}`
      : `${many(row.inboxes, "agent inbox", "agent inboxes")} · ${row.checkedAt ? `Checked ${relative(row.checkedAt)}` : "Not checked yet"}`
  return (
    <li className="flex flex-col gap-4 rounded-[1.375rem] border bg-card px-5 pt-4.5 pb-4 transition-[border-color,box-shadow] hover:border-primary/30 hover:shadow-[0_14px_30px_-22px_rgb(19_36_66/0.5)]">
      <div className="flex items-start justify-between gap-3.5">
        <div className="min-w-0">
          <Link to={page} className="font-mono text-[1.03rem] leading-snug font-semibold tracking-tight wrap-anywhere hover:text-primary">
            {row.name}
          </Link>
          <p className="mt-1 text-[0.8125rem] text-muted-foreground">
            In: {PROVIDER[row.provider].label} · Out: {carrierLabel(row)}
          </p>
        </div>
        <Stamp row={row} />
      </div>
      <RouteBar
        parts={[
          { key: "Ownership", said: OWNERSHIP[row.ownership] },
          { key: "Receiving", said: receivingState(row) },
          { key: "Sending", said: sendingState(row) },
        ]}
      />
      {found ? (
        <Strip tone={found.tone} icon={TONE_ICON[found.tone]}>
          <b className="font-semibold">{found.title}.</b> {found.said}
        </Strip>
      ) : row.ownership === "lapsed" ? (
        <Strip tone="bad" icon={UnlinkIcon}>
          <b className="font-semibold">The TXT record was missing for 3 days.</b>{" "}
          {row.inboxes > 0 ? `Its ${many(row.inboxes, "agent inbox", "agent inboxes")} stopped. ` : ""}Put the record back, then verify.
        </Strip>
      ) : row.sending === "suspended" ? (
        <Strip tone="bad" icon={TriangleAlertIcon}>
          <b className="font-semibold">Sending stopped.</b> The carrier turned the login or key down. Save a new one on its page.
        </Strip>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-dashed pt-3">
        <p className="min-w-0 flex-[1_1_12rem] text-[0.8125rem] text-muted-foreground" title={row.checkedAt ? when(row.checkedAt) : undefined}>
          {foot}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={check} disabled={verify.isPending}>
            {verify.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            {verify.isPending ? "Checking" : "Verify DNS"}
          </Button>
          <Button size="sm" variant={row.ownership === "verified" ? "outline" : "default"} render={<Link to={page} />} nativeButton={false}>
            {row.ownership === "verified" ? "Open" : row.ownership === "lapsed" ? "Put the record back" : "Finish setup"}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        </div>
      </div>
    </li>
  )
}
