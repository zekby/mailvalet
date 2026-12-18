// Small pieces of the Agent inboxes and Domains tabs: a state at a glance, and a numbered step of a setup.
import { cn } from "cn"
import type { Tone } from "@/lib/domain-words"

const TONE: Record<Tone, string> = {
  ok: "border-success/35 bg-success/10 text-success",
  wait: "border-warning/40 bg-warning/10 text-warning",
  bad: "border-destructive/35 bg-destructive/10 text-destructive",
  idle: "border-border bg-muted text-muted-foreground",
}

/** `label`: what the state is of, such as "Receiving"; left out when the value says it all. */
export function StatePill({ tone, label, value }: { tone: Tone; label?: string; value: string }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap", TONE[tone])}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {label ? <span className="text-foreground/70">{label}:</span> : null}
      {value}
    </span>
  )
}

export function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span aria-hidden="true" className="flex size-5 items-center justify-center rounded-full bg-primary text-[0.6875rem] font-bold text-primary-foreground">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  )
}

/** A line under a tab's title: what the tab holds, and its one action. */
export function TabIntro({ text, action }: { text: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <p className="max-w-2xl text-sm text-muted-foreground">{text}</p>
      {action}
    </div>
  )
}
