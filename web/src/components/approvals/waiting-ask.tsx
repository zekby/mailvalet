import { Clock3Icon, PaperclipIcon, RefreshCwIcon, SendIcon, TriangleAlertIcon } from "lucide-react"
import { Link } from "react-router"
import { EditDraft } from "@/components/approvals/edit-draft"
import { AgentFace } from "@/components/face"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { relative, when } from "@/lib/time"
import type { AskView } from "../../../../src/panel/types.ts"

type Props = {
  ask: AskView
  paused: boolean
  pending?: boolean
  refreshing: boolean
  retry: () => void
  reply: (yes: boolean) => void
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere">{value}</dd>
    </div>
  )
}

export function WaitingAsk({ ask, paused, pending, retry, refreshing, reply }: Props) {
  const mail = ask.mail
  return (
    <article className="isolate overflow-hidden rounded-2xl border bg-card">
      <div className="airmail" />
      <div className="relative px-4 pt-5 pb-6 sm:px-8 sm:pt-7">
        <img src="/postmark.svg" alt="" className="postmark absolute top-4 right-6 w-28 rotate-12 opacity-40 max-sm:hidden" />
        <div className="flex flex-wrap items-center gap-2 text-sm sm:pr-32">
          <AgentFace name={ask.agent} className="size-7" />
          <span className="font-medium wrap-anywhere">{ask.agent}</span>
          <span title={when(ask.createdAt)} className="text-[0.8125rem] text-muted-foreground">· {relative(ask.createdAt)}</span>
        </div>
        <h2 tabIndex={-1} className="mt-5 text-[1.35rem] leading-tight font-semibold tracking-[-0.025em] wrap-anywhere outline-none sm:pr-24 sm:text-[1.625rem]">
          {mail ? mail.subject || "(No subject)" : "Draft unavailable"}
        </h2>
        {mail ? (
          <>
            <dl className="mt-4 space-y-1 text-sm leading-relaxed">
              <Line label="To" value={mail.to.join(", ") || "(No direct recipients)"} />
              {mail.cc.length > 0 && <Line label="Cc" value={mail.cc.join(", ")} />}
              {mail.bcc.length > 0 && <Line label="Bcc" value={mail.bcc.join(", ")} />}
              <Line label="From" value={mail.from} />
              {ask.mailbox !== mail.from && <Line label="Account" value={ask.mailbox} />}
            </dl>
            <div className="mt-5 border-t pt-5">
              <p className="max-w-[68ch] text-base leading-[1.65] wrap-anywhere whitespace-pre-wrap">{mail.text || "(No message body)"}</p>
              {mail.cut && <p className="mt-4 text-sm font-medium text-destructive">Part of the message is hidden. Read the full draft in your mail app before approving.</p>}
              {mail.files.length > 0 && (
                <ul className="mt-5 space-y-2">
                  {mail.files.map((file, index) => (
                    <li className="flex items-baseline gap-2 text-sm wrap-anywhere" key={index}>
                      <PaperclipIcon aria-label="Attachment" className="size-4 shrink-0 self-start text-muted-foreground" />{file}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <Alert className="mt-4" variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>Couldn’t read the draft in {ask.mailbox}</AlertTitle>
            <AlertDescription>Retry to review the message before sending. You can still decline it.</AlertDescription>
            <Button variant="outline" className="col-start-2 mt-2 justify-self-start text-foreground" onClick={retry} disabled={refreshing}>
              {refreshing ? <Spinner /> : <RefreshCwIcon />} Retry
            </Button>
          </Alert>
        )}
        {paused && <p className="mt-4 text-sm text-warning">Sending is paused. <Link to="/panel/settings" className="underline">Resume agents in Settings</Link> to approve this email.</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t px-4 py-4 sm:px-8 sm:py-5">
        <p className="flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground" title={when(ask.expiresAt)}>
          <Clock3Icon className="size-4" /> Expires {relative(ask.expiresAt)}
        </p>
        <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full max-sm:*:grow max-[370px]:*:px-3">
          <EditDraft ask={ask} disabled={pending !== undefined} />
          <Button size="lg" variant="outline" onClick={() => reply(false)} disabled={pending !== undefined}>
            {pending === false && <Spinner />} Decline
          </Button>
          <Button size="lg" onClick={() => reply(true)} disabled={pending !== undefined || !mail || paused}>
            {pending === true ? <Spinner /> : <SendIcon />} Approve &amp; send
          </Button>
        </div>
      </div>
    </article>
  )
}
