import { ArrowRightIcon, CheckIcon, MailPlusIcon, PlusIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { cn } from "cn"
import { AddAgent } from "@/components/agents/add-agent"
import { ConnectDialog } from "@/components/mailboxes/connect-dialog"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { count, many } from "@/lib/numbers"
import { clock, limitResetsAt, since } from "@/lib/time"
import type { DayCount, PanelState } from "../../../../src/panel/types.ts"

export function Attention({ state }: { state: PanelState }) {
  const { broken, cutOff } = state.counts
  if (!broken) return null
  return (
    <Alert className="border-warning/25 bg-warning/6" role="status">
      <TriangleAlertIcon className="text-warning" />
      <AlertTitle>{many(broken, "mailbox", "mailboxes")} {broken === 1 ? "needs" : "need"} attention</AlertTitle>
      <AlertDescription>
        {cutOff ? `${many(cutOff, "agent")} ${cutOff === 1 ? "has" : "have"} lost access. ` : ""}
        Reconnect with a new app password.
      </AlertDescription>
      <AlertAction>
        <Button size="sm" variant="outline" render={<Link to="/panel/mailboxes?only=broken" />} nativeButton={false}>
          Reconnect <ArrowRightIcon />
        </Button>
      </AlertAction>
    </Alert>
  )
}

export function InboxStatus({ state, waitingSince }: { state: PanelState; waitingSince: number | null }) {
  const waiting = state.waiting > 0
  return (
    <section className="relative isolate flex min-h-44 items-center overflow-hidden rounded-2xl bg-paper px-5 py-6 sm:min-h-48 sm:px-8">
      <div className="max-w-[68%] sm:max-w-[60%]">
        <h2 className="text-[1.4rem] leading-[1.15] font-semibold tracking-[-0.035em] sm:text-[1.9rem]">
          {waiting ? many(state.waiting, "email") + " awaiting approval" : "No emails awaiting approval"}
        </h2>
        <p className="mt-2 text-sm text-foreground/75 sm:text-[0.9375rem]">
          {waiting
            ? waitingSince === null ? "Review each draft before it goes out." : `Oldest request · ${since(waitingSince)} ago`
            : "Drafts that need your approval will appear here."}
        </p>
        <Button className="mt-5" variant={waiting ? "default" : "outline"} render={<Link to="/panel/approvals" />} nativeButton={false}>
          {waiting ? "Review drafts" : "View approvals"} <ArrowRightIcon />
        </Button>
      </div>
      <img src="/postmark.svg" alt="" className="postmark absolute right-[24%] -z-10 w-36 -rotate-12 opacity-35 max-lg:hidden" />
      <img src="/postal.webp" alt="" className="postal-art absolute right-[-2%] -z-10 w-[38%] max-w-56 object-right sm:right-[4%]" />
    </section>
  )
}

export function FirstSteps({ state }: { state: PanelState }) {
  const [connecting, setConnecting] = useState(false)
  const [adding, setAdding] = useState(false)
  const steps = [
    { title: "Use an app password", says: "Create one in your mail provider’s settings.", done: state.counts.mailboxes > 0 },
    { title: "Add your agent", says: "Connect from your AI app or create a key.", done: state.counts.agents > 0 },
    { title: "Choose its access", says: "Set limits for this mailbox and review them.", done: false },
  ]
  const next = steps.findIndex((step) => !step.done)
  return (
    <div className="mx-auto grid max-w-lg items-center gap-8 sm:mt-[5vh] md:max-w-4xl md:grid-cols-2 md:gap-12">
      <div className="flex flex-col items-center text-center">
        <img src="/postal.webp" alt="" className="postal-art -my-3 w-[min(56vw,25svh)] md:w-64" />
        <h1 className="mt-4 max-w-[15ch] text-[1.875rem] leading-[1.08] font-semibold tracking-[-0.04em] sm:text-[2.5rem]">
          {["Connect your first mailbox", "Add your first agent", "Choose mailbox access"][next]}
        </h1>
        <p className="mt-3 max-w-[34ch] text-[0.9375rem] leading-relaxed text-muted-foreground sm:text-base">
          {["Your agents can’t read or send email until you give them access.", "Connect your AI app to Mailvalet. You’ll choose what it can do next.", "Pick an agent and a mailbox. You control what it can read, draft or send."][next]}
        </p>
        <div className="mt-5 w-full *:w-full sm:w-auto">
          {next === 0 ? (
            <Button size="lg" onClick={() => setConnecting(true)}><MailPlusIcon /> Connect a mailbox</Button>
          ) : next === 1 ? (
            <Button size="lg" onClick={() => setAdding(true)}><PlusIcon /> Add an agent</Button>
          ) : (
            <Button size="lg" render={<Link to="/panel/agents" />} nativeButton={false}>Choose an agent <ArrowRightIcon /></Button>
          )}
        </div>
      </div>
      <div className="relative isolate md:overflow-hidden md:rounded-2xl md:border md:bg-card">
        <div className="airmail max-md:hidden" />
        <img src="/postmark.svg" alt="" className="postmark stamp-in absolute top-5 right-4 w-28 rotate-12 opacity-50 max-md:hidden" />
        <div className="px-1 md:p-8">
          <p className="mb-11 text-sm font-medium text-muted-foreground max-md:hidden">Step {next + 1} of 3</p>
          <ol className="space-y-6">
            {steps.map((step, index) => (
              <li key={step.title} aria-current={index === next ? "step" : undefined}
                className="relative flex gap-3.5 text-sm not-last:before:absolute not-last:before:inset-y-0 not-last:before:top-8 not-last:before:-bottom-5 not-last:before:left-3.5 not-last:before:border-l not-last:before:border-dashed not-last:before:border-muted-foreground/45">
                <span className={cn("grid size-7 shrink-0 place-items-center rounded-full border text-[0.8125rem] font-semibold tabular-nums",
                  step.done ? "border-success/20 bg-success/10 text-success" : index === next ? "border-transparent bg-primary text-primary-foreground" : "text-muted-foreground")}>
                  {step.done ? <><CheckIcon className="size-4" /><span className="sr-only">Completed</span></> : index + 1}
                </span>
                <div>
                  <p className="mt-0.5 text-[0.9375rem] font-semibold">{step.title}</p>
                  <p className="mt-1 text-muted-foreground">{step.done ? index === 0 ? "Mailbox connected." : "Agent added." : step.says}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
      {connecting && <ConnectDialog open mailboxId={null} address="" auth={null} onOpenChange={setConnecting} />}
      <AddAgent open={adding} onOpenChange={setAdding} state={state} />
    </div>
  )
}

/** Today's counts on this clock, and the daily limit, which counts UTC days: it says when it starts again here. */
export function Today({ state, today }: { state: PanelState; today: DayCount | undefined }) {
  const { calls, limit } = state.usage
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      Today · {many(today?.agents ?? 0, "active agent")} · {many(today?.calls ?? 0, "call")}
      {limit !== null && ` · Daily limit ${count(calls)} of ${count(limit)}, resets at ${clock(limitResetsAt())}`}
    </p>
  )
}
