// The copy's shared domains on the Domains page: inboxes there need no domain of the person's own, but only reply, a few a day.
import { ArrowRightIcon, InfoIcon } from "lucide-react"
import { Link } from "react-router"
import { Postmark } from "@/components/domains/marks"
import { useInboxes } from "@/lib/domain-queries"
import { count, many } from "@/lib/numbers"
import type { Domains } from "../../../../src/panel/types.ts"

/** Inboxes the person holds on the shared domains, as their limit counts them. */
function useSharedUsed(shared: string[]): number | null {
  const inboxes = useInboxes()
  if (!inboxes.data) return null
  return inboxes.data.rows.filter((row) => shared.includes(row.address.slice(row.address.lastIndexOf("@") + 1))).length
}

function Meter({ used, max }: { used: number; max: number }) {
  return (
    <span
      role="meter"
      aria-label="Shared inboxes made"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={used}
      className="block h-1 overflow-hidden rounded-full bg-primary/15"
    >
      <span className="block h-1 rounded-full bg-primary" style={{ width: `${Math.min(100, (used / Math.max(1, max)) * 100)}%` }} />
    </span>
  )
}

/** `first`: the person has no domain yet, so this is the way to start without one. */
export function SharedNotice({ shared, limits, first }: Pick<Domains, "shared" | "limits"> & { first?: boolean }) {
  const used = useSharedUsed(shared)
  return (
    <section aria-label="Shared domain" className="relative isolate overflow-hidden rounded-[1.25rem] bg-paper px-5 py-4.5">
      <Postmark className="top-1/2 -right-8 w-52 -translate-y-1/2 -rotate-12 opacity-15" />
      <div className="flex max-w-3xl flex-col items-start gap-3">
        <p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold tracking-tight">
          <InfoIcon className="size-4 text-primary" />
          {first ? "Or start now on a shared domain" : shared.length === 1 ? "Shared domain" : "Shared domains"}
          {shared.map((name) => (
            <code key={name} className="rounded-md bg-card px-1.5 py-px font-mono text-[0.8125rem] wrap-anywhere">
              {name}
            </code>
          ))}
        </p>
        <p className="text-[0.84375rem] leading-relaxed text-foreground/80">
          You can make up to {many(limits.sharedInboxes, "agent inbox", "agent inboxes")} there without adding a domain. They only reply: each mail
          goes to the verified sender of the mail it answers, one recipient at a time.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <div className="flex min-w-42 flex-col gap-1.5 rounded-xl bg-card/80 px-3 py-2.5">
            <span className="text-lg leading-tight font-semibold tracking-tight tabular-nums">
              {used === null ? count(limits.sharedInboxes) : `${count(used)} of ${count(limits.sharedInboxes)}`}
            </span>
            {used === null ? null : <Meter used={used} max={limits.sharedInboxes} />}
            <span className="text-xs text-muted-foreground">{used === null ? "Agent inboxes at most" : "Agent inboxes you made there"}</span>
          </div>
          <div className="flex min-w-42 flex-col gap-1.5 rounded-xl bg-card/80 px-3 py-2.5">
            <span className="text-lg leading-tight font-semibold tracking-tight tabular-nums">{count(limits.sharedRecipientsADay)} a day</span>
            <span className="text-xs text-muted-foreground">Recipients at most, across all your shared inboxes</span>
          </div>
        </div>
        <Link to="/panel/mailboxes?tab=inboxes" className="text-link">
          Make one in Agent inboxes <ArrowRightIcon className="size-4" />
        </Link>
      </div>
    </section>
  )
}
