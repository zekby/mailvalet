// What one agent may do in one mailbox: level, rules, end time. The editor is a form over a copy, shows in plain words what the
// copy would allow, and saves only what the Worker's schema accepts, after a second yes for the choices that are hard to take back.
import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form"
import { ArrowLeftIcon, ChevronDownIcon, SlidersHorizontalIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Link, useBlocker, useNavigate, useParams } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { FirstCall } from "@/components/first-call"
import { MailboxFace } from "@/components/face"
import { AccessPreview, recipients } from "@/components/grant/access-preview"
import { type Confirm, confirmFor, GrantConfirmDialog, GrantSummary, isLast, UnsavedDialog } from "@/components/grant/grant-summary"
import { LevelPicker, SaveButtons } from "@/components/grant/rule-fields"
import { Ending, SendRules } from "@/components/grant/send-rules"
import { ViewRules } from "@/components/grant/view-rules"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { toast } from "@/components/ui/toast"
import { isGone, saidOf } from "@/lib/api"
import { type Draft, draftOf, type GrantChoice, grantOf, partsOf, type Problems, problemsOf, rulesFrom, type SetDraft } from "@/lib/grant"
import { useChangeGrant, useGrant, usePanelState, useShape } from "@/lib/queries"
import { many } from "@/lib/numbers"
import type { AgentName, GrantView as Grant, MailboxView, PanelState } from "../../../src/panel/types.ts"

/** The form's problems, each on its field. */
const checked = ({ value }: { value: Draft }) => ({ fields: problemsOf(value) })

export function GrantView() {
  const { clientId = "", mailboxId = "" } = useParams()
  const state = usePanelState()
  const grant = useGrant(clientId, mailboxId)
  if (grant.isError && isGone(grant.error)) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>This is no longer here</EmptyTitle>
          <EmptyDescription>The agent or the mailbox was removed.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link to="/panel/agents" />} nativeButton={false} variant="outline">
            Back to agents
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  if (grant.isError) return <LoadError error={grant.error} retry={() => grant.refetch()} />
  if (state.isError) return <LoadError error={state.error} retry={() => state.refetch()} />
  if (grant.isPending || state.isPending) return <ListSkeleton rows={4} />
  return <Editor key={`${clientId}/${mailboxId}`} agent={grant.data.agent} mailbox={grant.data.mailbox} saved={grant.data.grant} state={state.data} />
}

function Editor({ agent, mailbox, saved, state }: { agent: AgentName; mailbox: MailboxView; saved: Grant | null; state: PanelState }) {
  const navigate = useNavigate()
  const form = useForm({
    defaultValues: draftOf(saved),
    // Checked again on submit: an end time can pass while the editor stays open; editing clears that error too.
    validationLogic: revalidateLogic({ mode: "change", modeAfterSubmission: "change" }),
    validators: { onMount: checked, onDynamic: checked },
    onSubmit: ({ value }) => askSave(grantOf(value)),
  })
  const { values: draft, fieldMeta, isValid: valid, isDefaultValue } = useSelector(form.store)
  const problems: Problems = Object.fromEntries(Object.entries(fieldMeta).map(([field, meta]) => [field, meta?.errors[0]]))
  const changed = !isDefaultValue
  const [first, setFirst] = useState(false)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [review, setReview] = useState(false)
  const parts = partsOf(draft.level)
  const shape = useShape(mailbox.id, mailbox.problem === null && parts.view)
  const change = useChangeGrant()

  const grant = valid ? grantOf(draft) : null
  const blocker = useBlocker(({ currentLocation, nextLocation }) => changed && !change.isPending && currentLocation.pathname !== nextLocation.pathname)

  const set: SetDraft = (key, value) => form.setFieldValue(key, value as never)

  const save = (grant: GrantChoice) => {
    setConfirm(null)
    change.mutate(
      { clientId: agent.clientId, mailboxId: mailbox.id, grant },
      {
        onSuccess: () => {
          // What was saved is the form's new starting point; the refetched grant takes its place when it differs.
          form.reset(form.state.values)
          setFirst(!!grant && agent.mailboxes === 0)
          toast.add({ type: "success", title: grant ? "Access saved" : "Access revoked", description: `${agent.name} · ${mailbox.address}` })
          if (!grant && saved && isLast(agent)) navigate("/panel/agents")
        },
        onError: (error) => toast.add({ type: "error", title: "Not saved", description: saidOf(error) }),
      }
    )
  }

  function askSave(grant: GrantChoice) {
    if (!changed || change.isPending) return
    setReview(false)
    const question = confirmFor(agent, grant, saved !== null, mailbox.address, state.limits.sendsPerDay)
    if (question) setConfirm(question)
    else save(grant)
  }

  const send = rulesFrom(draft).send
  const reset = () => form.reset()
  const removing = draft.level === "none" && saved !== null

  return (
    <div className="flex flex-col gap-4 lg:gap-7">
      <div>
        <Link className="text-link max-w-full text-sm" to={`/panel/agents/${encodeURIComponent(agent.clientId)}`}>
          <ArrowLeftIcon className="size-4 shrink-0" /> <span className="truncate">{agent.name}</span>
        </Link>
        <h1 className="mt-3 text-[1.75rem] leading-tight font-semibold tracking-[-0.035em] sm:text-[2.125rem]">Mailbox access</h1>
        <p className="mt-2 flex items-center gap-2 text-sm wrap-anywhere text-muted-foreground">
          <MailboxFace address={mailbox.address} server={mailbox.server} size="sm" />{mailbox.address}
        </p>
      </div>

      {mailbox.problem ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Reconnect this mailbox</AlertTitle>
          <AlertDescription>
            Agents cannot reach it until you <Link className="underline underline-offset-4" to="/panel/mailboxes">connect it again</Link>. You can still set access now.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_23rem] xl:gap-10">
        <div className="flex min-w-0 flex-col gap-3 sm:gap-4" inert={change.isPending}>
          <LevelPicker value={draft.level} saved={saved?.level ?? "none"} onChange={(level) => set("level", level)} />
          {draft.level === "full" && (
            <Alert className="border-warning/25 bg-warning/6" role="status">
              <TriangleAlertIcon className="text-warning" />
              <AlertTitle>Sends without your approval</AlertTitle>
              <AlertDescription className="text-foreground/85">
                {valid ? recipients(send) + " · " + many(send?.perDay ?? state.limits.sendsPerDay, "email") + " per 24 hours." : "Review the sending limits below."}
              </AlertDescription>
            </Alert>
          )}
          {parts.view && (
            <details className="rounded-xl border bg-card px-4 sm:px-5">
              <summary className="disclosure">
                <SlidersHorizontalIcon /> Set limits and expiration <ChevronDownIcon />
              </summary>
              <div className="space-y-7 border-t py-6 [&_legend]:font-semibold [&_legend]:tracking-tight">
                {!valid && <p role="alert" className="text-sm text-destructive">Check the marked fields before saving.</p>}
                {parts.send && <SendRules draft={draft} set={set} shape={shape} problems={problems} state={state} asks={parts.asks} />}
                <ViewRules draft={draft} set={set} shape={shape} problems={problems} parts={parts} />
                <Ending draft={draft} set={set} problem={problems.expiresAt} />
              </div>
            </details>
          )}
          {changed ? (
            <div className="sticky bottom-(--tab-height) z-30 -mx-4 border-t bg-background px-4 py-2.5 lg:hidden">
              {!valid && <p className="mb-2 text-sm text-destructive">Check your limits and expiration.</p>}
              <SaveButtons changed valid={valid} removing={removing} pending={change.isPending} reset={reset} onSave={() => setReview(true)} review />
            </div>
          ) : saved && (
            <Button variant="outline" className="lg:hidden" onClick={() => setReview(true)}>Review current access</Button>
          )}
          {first && saved && !changed && !state.paused && !mailbox.problem && <FirstCall clientId={agent.clientId} />}
          {change.isSuccess && saved && !changed && (
            <Link className="text-link mt-1 text-sm" to={`/panel/agents/${encodeURIComponent(agent.clientId)}`}>
              <ArrowLeftIcon className="size-4" /> Back to agent
            </Link>
          )}
        </div>
        <GrantSummary name={agent.name} mailbox={mailbox.address} changed={changed} valid={valid}
          removing={removing} pending={change.isPending} reset={reset} onSave={() => form.handleSubmit()} open={review} onOpenChange={setReview}>
          <AccessPreview grant={grant} limit={state.limits.sendsPerDay} shape={shape.data} />
        </GrantSummary>
      </div>

      <GrantConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)} onConfirm={() => save(grant)} />
      <UnsavedDialog open={blocker.state === "blocked"} onStay={() => blocker.reset?.()} onLeave={() => blocker.proceed?.()} />
    </div>
  )
}
