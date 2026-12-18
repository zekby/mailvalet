import { ChevronRightIcon } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { cn } from "cn"
import { AgentFace } from "@/components/face"
import { Pager } from "@/components/list-bits"
import { Badge } from "@/components/ui/badge"
import { toast } from "@/components/ui/toast"
import { WaitingAsk } from "./waiting-ask"
import { saidOf } from "@/lib/api"
import { many } from "@/lib/numbers"
import { useAnswer } from "@/lib/queries"
import { when } from "@/lib/time"
import type { AsksPage, AskView } from "../../../../src/panel/types.ts"

const STATE_COPY = { waiting: "Waiting", running: "Sending", sent: "Sent", declined: "Declined", failed: "Failed" }

type Props = {
  page: AsksPage
  waiting: boolean
  loading: boolean
  refreshing: boolean
  narrowed: boolean
  noticesByMail: boolean
  paused: boolean
  retry: () => void
  toPage: (page: number) => void
}

export function AsksList({ page, waiting, loading, refreshing, narrowed, noticesByMail, paused, retry, toPage }: Props) {
  const navigate = useNavigate()
  const [selected, setSelected] = useState<string>()
  const [focusAfter, setFocusAfter] = useState<string>()
  const detail = useRef<HTMLDivElement>(null)
  const answer = useAnswer()
  const current = page.rows.find((row) => row.id === selected) ?? page.rows[0]
  const clear = waiting && !narrowed

  useLayoutEffect(() => {
    if (!focusAfter || loading || !waiting || current?.id === focusAfter) return
    const panel = detail.current
    if (!panel) return
    panel.querySelector("h2")?.focus({ preventScroll: true })
    const top = panel.getBoundingClientRect().top
    if (top < 72 || top > window.innerHeight / 2) panel.scrollIntoView({ block: "start" })
    setFocusAfter(undefined)
  }, [focusAfter, current?.id, loading, waiting])

  function reply(ask: AskView, yes: boolean) {
    if (answer.isPending || loading || (yes && (paused || !ask.mail))) return
    answer.mutate(yes ? { id: ask.id, yes: true, revision: ask.revision } : { id: ask.id, yes: false }, {
      onSuccess: (result) => {
        if (result.state === "sent") {
          const filters = new URLSearchParams({ agent: ask.clientId, mailbox: ask.mailboxId })
          const notice = toast.add({
            type: result.reason ? "warning" : "success",
            title: result.reason ? "Sent to some recipients" : "Email sent",
            description: result.reason && <span className="block max-h-36 overflow-y-auto wrap-anywhere">{result.reason}</span>,
            actionProps: {
              children: "View activity",
              onClick: () => {
                toast.close(notice)
                navigate(`/panel/activity?${filters}`)
              },
            },
          })
        } else if (result.state === "declined") toast.add({ title: "Declined", description: "The draft stays in the mailbox." })
        else if (result.state === "running") toast.add({ title: "Sending email" })
        else toast.add({ type: "error", title: "Couldn’t send email", description: result.reason ?? undefined })
        setSelected(undefined)
        setFocusAfter(ask.id)
      },
      onError: (error) => toast.add({ type: "error", title: "Couldn’t confirm your decision", description: saidOf(error) }),
    })
  }

  return (
    <>
      <p className="sr-only" role="status">{many(page.counts.waiting, "email")} awaiting approval</p>
      {loading ? <div role="status" className="py-8 text-center text-sm text-muted-foreground">Loading requests…</div> : !current ? (
        <div ref={detail} className="mx-auto flex max-w-sm flex-col items-center py-6 text-center">
          <img className="postal-art w-48" alt="" src="/postal.webp" />
          <h2 tabIndex={-1} className="mt-3 text-2xl font-semibold tracking-tight outline-none">{clear ? "You’re all caught up" : "No matching requests"}</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {clear ? "Drafts waiting for your approval will appear here." + (noticesByMail ? " We’ll email you when one arrives." : "") : "Try another status, agent or mailbox."}
          </p>
        </div>
      ) : !waiting ? (
        <ul className="divide-y rounded-xl border bg-card px-4 sm:px-6">
          {page.rows.map((ask) => <AnsweredLine key={ask.id} ask={ask} />)}
        </ul>
      ) : (
        <div className={cn("grid items-start gap-5", page.rows.length > 1 ? "lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]" : "w-full max-w-3xl")}>
          <div ref={detail} className="min-w-0 lg:col-end-[-1] lg:row-start-1">
            <WaitingAsk key={current.id} ask={current} paused={paused} pending={answer.isPending ? answer.variables.yes : undefined}
              retry={retry} refreshing={refreshing} reply={(yes) => reply(current, yes)} />
          </div>
          {page.rows.length > 1 && (
            <ul className="space-y-1 lg:col-start-1 lg:row-start-1">
              {page.rows.map((ask) => (
                <li key={ask.id} className={ask === current ? "max-lg:hidden" : ""}>
                  <button type="button" aria-current={ask === current ? "true" : undefined} disabled={answer.isPending}
                    aria-label={ask.agent + ", " + (ask.mail?.subject || ask.mailbox)}
                    onClick={() => { setSelected(ask.id); setFocusAfter(current.id) }}
                    className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-transparent p-3.5 text-left hover:bg-muted aria-current:border-primary/25 aria-current:bg-accent max-lg:border-border max-lg:bg-card">
                    <AgentFace name={ask.agent} />
                    <span className="min-w-0 space-y-1 text-sm">
                      <span className="block truncate font-semibold">{ask.mail ? ask.mail.subject || "(No subject)" : "Draft unavailable"}</span>
                      <span className="block truncate text-[0.8125rem] text-muted-foreground">{ask.mail?.to.length ? "To " + ask.mail.to.join(", ") : ask.mailbox}</span>
                    </span>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Pager page={page.page} size={page.size} shown={page.rows.length} total={page.total} toPage={toPage} />
    </>
  )
}

function AnsweredLine({ ask }: { ask: AskView }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-4 text-sm sm:grid-cols-[1fr_6rem_11rem_11rem]">
      <div className="flex items-center gap-3">
        <AgentFace name={ask.agent} />
        <div className="min-w-0 wrap-anywhere">
          <p className="font-medium">{ask.agent}</p>
          <p className="text-[0.8125rem] text-muted-foreground">{ask.mailbox}</p>
        </div>
      </div>
      <Badge variant={ask.state === "failed" ? "destructive" : "secondary"}>{STATE_COPY[ask.state]}</Badge>
      <span className="text-xs text-muted-foreground max-sm:col-span-2">Requested {when(ask.createdAt)}</span>
      <span className="text-xs text-muted-foreground max-sm:col-span-2">{ask.decidedAt && "Decided " + when(ask.decidedAt)}</span>
      {ask.reason && <p className="col-span-full text-sm text-muted-foreground">{ask.reason}</p>}
    </li>
  )
}
