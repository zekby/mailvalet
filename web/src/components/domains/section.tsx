// The frame of each part of a domain's page: a numbered section with its state, a tool row inside one, a check of the domain's DNS
// now with what it found, and the domain's recent checks and changes.
import type { LucideIcon } from "lucide-react"
import { CheckIcon, HistoryIcon, RefreshCwIcon } from "lucide-react"
import { cn } from "cn"
import { DOT, ToneAlert } from "@/components/domains/marks"
import { StatePill } from "@/components/mailboxes/state-pill"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useVerifyDomain } from "@/lib/domain-queries"
import { checkLine, checkTone, OUTCOME, type Said } from "@/lib/domain-words"
import { relative, when } from "@/lib/time"
import type { DomainCheck } from "../../../../src/panel/types.ts"

type SectionProps = { id: string; n: number; title: string; said: Said; desc: React.ReactNode; children: React.ReactNode }

export function Section({ id, n, title, said, desc, children }: SectionProps) {
  const done = said.tone === "ok"
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="rounded-[1.375rem] border bg-card px-4 pt-4.5 pb-5 sm:px-6 sm:pt-5.5 sm:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              "grid size-6.5 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground",
              done && "bg-success/12 text-success ring-1 ring-success/25 ring-inset"
            )}
          >
            {done ? <CheckIcon className="size-3.5" /> : n}
          </span>
          <h2 id={`${id}-title`} className="text-lg leading-snug font-semibold tracking-tight">
            {title}
          </h2>
        </div>
        <StatePill tone={said.tone} value={said.label} />
      </div>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{desc}</p>
      <div className="mt-4.5 flex flex-col gap-4">{children}</div>
    </section>
  )
}

type ToolProps = { icon: LucideIcon; title: string; said: React.ReactNode; action: React.ReactNode; plain?: boolean }

/** A row inside a section: what a tool does, and its button. `plain`: a bordered card rather than paper. */
export function Tool({ icon: Icon, title, said, action, plain }: ToolProps) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5", plain ? "border bg-card" : "bg-paper/70")}>
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <Icon className="size-4 text-primary" /> {title}
        </p>
        <div className="mt-0.5 text-[0.8125rem] leading-relaxed text-muted-foreground">{said}</div>
      </div>
      {action}
    </div>
  )
}

/** A check of the domain's DNS now, by a button of the section, and what it found under it. */
export function useCheckNow(id: string) {
  const verify = useVerifyDomain()
  const button = (variant: "default" | "outline") => (
    <Button size={variant === "default" ? "default" : "sm"} variant={variant} onClick={() => verify.mutate(id)} disabled={verify.isPending}>
      {verify.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
      {verify.isPending ? "Checking" : "Verify DNS"}
    </Button>
  )
  const found = verify.data ? OUTCOME[verify.data.outcome] : null
  const result = verify.isError ? (
    <ToneAlert tone="bad" title="Not checked">
      {saidOf(verify.error)}
    </ToneAlert>
  ) : found ? (
    <ToneAlert tone={found.tone} title={found.title}>
      {found.said}
    </ToneAlert>
  ) : null
  return { button, result }
}

const CHECKS_SHOWN = 6

export function History({ checks }: { checks: DomainCheck[] }) {
  if (checks.length === 0) return null
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[0.78125rem] font-semibold text-muted-foreground">
        <HistoryIcon className="size-3.5" /> Recent
      </p>
      <ol className="mt-2 flex flex-col">
        {checks.slice(0, CHECKS_SHOWN).map((check, index) => (
          <li
            key={`${check.at}-${index}`}
            className="relative grid grid-cols-[0.75rem_minmax(0,1fr)_auto] gap-2.5 py-1.25 text-[0.8125rem] [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:top-4.75 [&:not(:last-child)]:before:-bottom-1.75 [&:not(:last-child)]:before:left-[3.5px] [&:not(:last-child)]:before:border-l [&:not(:last-child)]:before:border-dashed"
          >
            <span aria-hidden="true" className={cn("mt-1.5 size-2 rounded-full", DOT[checkTone(check)])} />
            <span>{checkLine(check)}</span>
            <time dateTime={new Date(check.at * 1000).toISOString()} title={when(check.at)} className="whitespace-nowrap text-muted-foreground">
              {relative(check.at)}
            </time>
          </li>
        ))}
      </ol>
    </div>
  )
}
