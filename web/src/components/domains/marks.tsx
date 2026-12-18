// How a domain's states look on the Domains pages: a tone's colors, the three bars of a card, an alert in a tone, a numbered step,
// and the postal marks drawn from public/postmark.svg.
import type { LucideIcon } from "lucide-react"
import { CheckIcon, ClockIcon, InfoIcon, TriangleAlertIcon } from "lucide-react"
import { cn } from "cn"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import type { Said, Tone } from "@/lib/domain-words"

export const TEXT: Record<Tone, string> = { ok: "text-success", wait: "text-warning", bad: "text-destructive", idle: "text-muted-foreground" }

/** A round mark of a state: a soft fill in its tone. */
export const SOFT: Record<Tone, string> = {
  ok: "bg-success/12 text-success",
  wait: "bg-warning/13 text-warning",
  bad: "bg-destructive/11 text-destructive",
  idle: "bg-muted text-muted-foreground",
}

const BAR: Record<Tone, string> = { ok: "bg-success", wait: "bar-waiting", bad: "bg-destructive", idle: "bg-border" }

const BOX: Record<Tone, string> = {
  ok: "border-success/35 bg-success/8",
  wait: "border-warning/40 bg-warning/8",
  bad: "border-destructive/35 bg-destructive/7",
  idle: "",
}

export const TONE_ICON: Record<Tone, LucideIcon> = { ok: CheckIcon, wait: ClockIcon, bad: TriangleAlertIcon, idle: InfoIcon }

export const DOT: Record<Tone, string> = { ok: "bg-success", wait: "bg-warning", bad: "bg-destructive", idle: "bg-muted-foreground/50" }

type ToneAlertProps = { tone: Tone; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; icon?: LucideIcon; className?: string }

/** An alert in a state's tone: what a check found, a warning, a change that went through. */
export function ToneAlert({ tone, title, children, action, icon, className }: ToneAlertProps) {
  const Icon = icon ?? TONE_ICON[tone]
  return (
    <Alert role="status" className={cn("rounded-2xl", BOX[tone], className)}>
      <Icon className={tone === "idle" ? "text-primary" : TEXT[tone]} />
      <AlertTitle className="font-semibold">{title}</AlertTitle>
      {children ? <AlertDescription className="text-foreground/80">{children}</AlertDescription> : null}
      {action ? <div className="col-start-2 mt-2 flex flex-wrap items-center gap-2.5">{action}</div> : null}
    </Alert>
  )
}

/** A card's three states as bars: striped while waiting on the person or DNS. */
export function RouteBar({ parts }: { parts: { key: string; said: Said }[] }) {
  return (
    <ol aria-label="Setup state" className="grid grid-cols-3 gap-3">
      {parts.map(({ key, said }) => (
        <li key={key} className="flex min-w-0 flex-col gap-0.5">
          <span aria-hidden="true" className={cn("mb-1.5 h-1 rounded-full", BAR[said.tone])} />
          <span className="text-xs text-muted-foreground">{key}</span>
          <span className={cn("truncate text-[0.8125rem] font-semibold", TEXT[said.tone])}>{said.label}</span>
        </li>
      ))}
    </ol>
  )
}

/** A step of a short list: its number, or a check once done. `now`: the step to take next. */
export function StepNumber({ n, done, now }: { n: number; done?: boolean; now?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-full border bg-card text-[0.8125rem] font-semibold text-muted-foreground tabular-nums",
        now && "border-transparent bg-primary text-primary-foreground",
        done && "border-success/25 bg-success/12 text-success"
      )}
    >
      {done ? <CheckIcon className="size-3.5" /> : n}
    </span>
  )
}

export function Postmark({ className }: { className?: string }) {
  return <img src="/postmark.svg" alt="" className={cn("postmark absolute -z-10", className)} />
}

/** The striped edge of an airmail envelope, on top of a card. */
export const Airmail = () => <div aria-hidden="true" className="airmail" />
