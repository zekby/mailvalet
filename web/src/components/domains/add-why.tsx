// Why a subdomain, on the Add domain page: where the person's own mail goes and where the agents' will, as two lanes. Choosing a
// registrable domain itself turns it into the warning that all of its mail would move.
import { BotIcon, ChevronDownIcon, InfoIcon, MailIcon, TriangleAlertIcon } from "lucide-react"
import { cn } from "cn"
import { StatePill } from "@/components/mailboxes/state-pill"
import type { Said } from "@/lib/domain-words"

type LaneProps = { from: string; to: React.ReactNode; said: Said; warn?: boolean }

function Lane({ from, to, said, warn }: LaneProps) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 rounded-xl bg-muted/55 px-3 py-2.5 sm:grid-cols-[minmax(0,auto)_2.75rem_minmax(0,1fr)_auto]",
        warn && "bg-warning/11"
      )}
    >
      <code className="col-span-full truncate font-mono text-[0.78125rem] sm:col-span-1">{from}</code>
      <span aria-hidden="true" className="relative h-2.5 max-sm:hidden">
        <span className="absolute top-[4.5px] right-1.5 left-0 border-t-[1.5px] border-dashed border-muted-foreground/70" />
        <span className="absolute top-px right-0 border-y-4 border-l-[7px] border-y-transparent border-l-muted-foreground/70" />
      </span>
      <span className={cn("flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-medium [&>svg]:size-3.75 [&>svg]:text-primary", warn && "[&>svg]:text-warning")}>{to}</span>
      <StatePill tone={said.tone} value={said.label} />
    </div>
  )
}

type Props = { parent: string; agents: string; apexChosen: boolean }

/** `parent`: the registrable domain of the person's own mail. `agents`: the name the agents get. */
export function WhySubdomain({ parent, agents, apexChosen }: Props) {
  return (
    <details open className={cn("group rounded-[1.125rem] border bg-card px-4.5 transition-colors", apexChosen && "border-warning/40 bg-warning/5")}>
      <summary className="flex list-none items-center gap-2.5 py-3.75 text-[0.9375rem] font-semibold [&::-webkit-details-marker]:hidden">
        {apexChosen ? <TriangleAlertIcon className="size-4 text-warning" /> : <InfoIcon className="size-4 text-muted-foreground" />}
        {apexChosen ? `All mail to ${parent} would move` : "Why a subdomain?"}
        <ChevronDownIcon className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-3 pb-4.5">
        <div className="flex flex-col gap-2">
          <Lane
            from={`you@${parent}`}
            warn={apexChosen}
            to={apexChosen ? (<><BotIcon /> Agent inboxes</>) : (<><MailIcon /> Your mail provider today</>)}
            said={apexChosen ? { label: "Moves", tone: "wait" } : { label: "Stays", tone: "ok" }}
          />
          <Lane from={`support@${agents}`} to={<><BotIcon /> Agent inboxes</>} said={{ label: "New", tone: "idle" }} />
        </div>
        <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
          {apexChosen
            ? `MX records say where a name's mail goes. Point the ones of ${parent} here and every mail to it, yours included, lands in agent inboxes. Choose this only for a domain that gets no mail yet. Its page reads its MX records and warns you if mail already goes somewhere.`
            : `MX records say where a name's mail goes, and each name has its own. ${agents} gets new ones, so the mail you get at ${parent} today never moves. Your own mail and your agents' mail stay apart.`}
        </p>
      </div>
    </details>
  )
}
