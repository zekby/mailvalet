// The top of a domain's page: its name with a postmark seal once verified, its three states as stops that lead to their sections,
// and a warning when its mail already goes elsewhere, with its subdomain one click away while nothing is in DNS yet.
import type { LucideIcon } from "lucide-react"
import { ArrowRightIcon, InboxIcon, SendIcon, ShieldCheckIcon } from "lucide-react"
import { format } from "date-fns"
import { useNavigate } from "react-router"
import { cn } from "cn"
import { Airmail, SOFT, TEXT, ToneAlert } from "@/components/domains/marks"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useAddDomain, useRemoveDomain } from "@/lib/domain-queries"
import { ownershipSays, OWNERSHIP, receivingSays, receivingState, type Said, sendingSays, sendingState } from "@/lib/domain-words"
import { many } from "@/lib/numbers"
import { dateOf } from "@/lib/time"
import type { DomainView } from "../../../../src/panel/types.ts"

/** A round postmark that says when the domain was proven. */
function Seal({ at }: { at: number }) {
  const date = format(dateOf(at), "MMM d yyyy").toUpperCase()
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label={`Verified ${date}`} className="stamp-in -mt-2 -mr-0.5 -mb-4 size-16 shrink-0 -rotate-10 text-primary sm:size-21.5">
      <circle cx="60" cy="60" r="55" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" strokeWidth="1" />
      <circle cx="60" cy="60" r="29" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <defs>
        <path id="seal-upper" d="M21 60a39 39 0 0 1 78 0" />
        <path id="seal-lower" d="M13 60a47 47 0 0 0 94 0" />
      </defs>
      <g fill="currentColor" fontWeight="700" textAnchor="middle">
        <text fontSize="11" letterSpacing="3.2">
          <textPath href="#seal-upper" startOffset="50%">VERIFIED</textPath>
        </text>
        <text fontSize="9" letterSpacing="2.4">
          <textPath href="#seal-lower" startOffset="50%">{date}</textPath>
        </text>
      </g>
      <path d="M48 61l8 8 16-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

type Stop = { id: string; key: string; icon: LucideIcon; said: Said; says: string }

function Stops({ view }: { view: DomainView }) {
  const stops: Stop[] = [
    { id: "own", key: "Ownership", icon: ShieldCheckIcon, said: OWNERSHIP[view.ownership], says: ownershipSays(view) },
    { id: "in", key: "Receiving", icon: InboxIcon, said: receivingState(view), says: receivingSays(view) },
    { id: "out", key: "Sending", icon: SendIcon, said: sendingState(view), says: sendingSays(view) },
  ]
  return (
    <nav aria-label="Setup state" className="overflow-hidden rounded-[1.375rem] border bg-card">
      <Airmail />
      <ol className="grid grid-cols-1 px-4.5 py-1 sm:grid-cols-3 sm:gap-6 sm:px-5.5 sm:py-5">
        {stops.map((stop, index) => (
          <li key={stop.id} className="py-3.5 not-first:border-t not-first:border-dashed sm:py-0 sm:not-first:border-t-0">
            <a
              href={`#${stop.id}`}
              onClick={(event) => {
                event.preventDefault()
                document.getElementById(stop.id)?.scrollIntoView({ behavior: "smooth", block: "start" })
              }}
              className="group grid grid-cols-[2.375rem_minmax(0,1fr)] gap-x-3 rounded-xl sm:flex sm:flex-col sm:gap-0.75"
            >
              <span className="row-span-3 flex items-center gap-2.5 sm:mb-2.25">
                <span className={cn("grid size-9.5 shrink-0 place-items-center rounded-full transition-transform group-hover:scale-107", SOFT[stop.said.tone])}>
                  <stop.icon className="size-4.5" />
                </span>
                {index < stops.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={cn("-mr-6 flex-1 border-t-2 border-dashed max-sm:hidden", stop.said.tone === "ok" && "border-solid border-success/45")}
                  />
                ) : null}
              </span>
              <span className="text-[0.78125rem] font-medium text-muted-foreground">{stop.key}</span>
              <span className={cn("text-base leading-snug font-semibold tracking-tight", TEXT[stop.said.tone], stop.said.tone === "idle" && "text-foreground")}>
                {stop.said.label}
              </span>
              <span className="text-[0.8125rem] leading-normal text-muted-foreground">{stop.says}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** The domain's MX already names other hosts: pointing them here would take all of its mail. */
function Conflict({ view }: { view: DomainView }) {
  const add = useAddDomain()
  const remove = useRemoveDomain()
  const navigate = useNavigate()
  const hosts = view.apexConflict?.hosts ?? []
  const suggest = view.apexConflict?.suggest ?? null
  const swappable = suggest !== null && view.ownership === "pending" && view.inboxes === 0
  const swap = (name: string) =>
    add.mutate(
      { name },
      {
        onSuccess: (added) => {
          remove.mutate(view.id)
          toast.add({ type: "success", title: `Now on ${added.name}`, description: `Mail at ${view.name} stays where it is.` })
          navigate(`/panel/domains/${added.id}`, { replace: true })
        },
        onError: (error) => toast.add({ type: "error", title: `${name} was not added`, description: saidOf(error) }),
      }
    )
  return (
    <ToneAlert
      tone="wait"
      title={`Mail for ${view.name} already goes elsewhere`}
      action={
        suggest && swappable ? (
          <>
            <Button size="sm" disabled={add.isPending} onClick={() => swap(suggest)}>
              {add.isPending ? <Spinner data-icon="inline-start" /> : null}
              Use {suggest}
              <ArrowRightIcon data-icon="inline-end" />
            </Button>
            <span className="text-[0.8125rem] text-muted-foreground">Nothing is in DNS yet, so the swap costs nothing.</span>
          </>
        ) : null
      }
    >
      Its MX records name {hosts.join(", ")}. Pointing them here would move all of that mail to agent inboxes.{" "}
      {suggest ? (
        <>
          A subdomain such as <b className="font-mono font-semibold">{suggest}</b> keeps it where it is.
        </>
      ) : (
        "Use a subdomain instead, so it stays where it is."
      )}
    </ToneAlert>
  )
}

export function DomainHead({ view }: { view: DomainView }) {
  const meta = [
    `Added ${format(dateOf(view.createdAt), "MMM d")}`,
    `${many(view.inboxes, "agent inbox", "agent inboxes")}${view.ownership === "lapsed" && view.inboxes > 0 ? ", stopped" : ""}`,
    view.checkedAt ? `Checked ${format(dateOf(view.checkedAt), "MMM d, HH:mm")}` : "Not checked yet",
  ].join(" · ")
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[1.6875rem] leading-tight font-semibold tracking-[-0.035em] wrap-anywhere sm:text-[2.125rem]">{view.name}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{meta}</p>
        </div>
        {view.ownership === "verified" && view.verifiedAt ? <Seal at={view.verifiedAt} /> : null}
      </div>
      <Stops view={view} />
      {view.apexConflict ? <Conflict view={view} /> : null}
    </>
  )
}
