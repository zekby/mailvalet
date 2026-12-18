// One agent: what it did lately, what it may do in each mailbox, its webhooks, how it signs in, and removing it.
import { ArrowLeftIcon, ArrowRightIcon, ChevronDownIcon, KeyRoundIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { AgentGrants } from "@/components/agents/agent-grants"
import { AgentHooks } from "@/components/agents/agent-hooks"
import { NewKey, RenameAgent } from "@/components/agents/agent-key"
import { ListSkeleton, LiveDot, LoadError } from "@/components/bits"
import { CallRow } from "@/components/call-row"
import { FirstCall } from "@/components/first-call"
import { AgentFace } from "@/components/face"
import { KeySetup, signInSteps } from "@/components/mailboxes/connect-help"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { isGone, saidOf } from "@/lib/api"
import { many } from "@/lib/numbers"
import { useAgent, usePanelState, useRemoveAgent } from "@/lib/queries"
import { dayOf, isLive, relative } from "@/lib/time"
import type { AgentPage, PanelState } from "../../../src/panel/types.ts"

export function AgentView() {
  const { clientId = "" } = useParams()
  const agent = useAgent(clientId)
  const state = usePanelState()
  if (agent.isError && isGone(agent.error)) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>This agent is not here anymore</EmptyTitle>
          <EmptyDescription>It was removed, or it lost its last mailbox and was signed out.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link to="/panel/agents" />} nativeButton={false} variant="outline">
            Back to agents
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  if (agent.isError) return <LoadError error={agent.error} retry={() => agent.refetch()} />
  if (state.isError) return <LoadError error={state.error} retry={() => state.refetch()} />
  if (agent.isPending || state.isPending) return <ListSkeleton />
  return <Page agent={agent.data} state={state.data} />
}

function Page({ agent, state }: { agent: AgentPage; state: PanelState }) {
  const live = isLive(agent.lastCallAt)
  const activity = `/panel/activity?agent=${encodeURIComponent(agent.clientId)}`
  return (
    <div className="flex flex-col gap-7 sm:gap-9">
      <div>
        <Link className="text-link text-sm" to="/panel/agents"><ArrowLeftIcon className="size-4" /> Agents</Link>
        <div className="mt-5 flex items-center gap-4">
          <AgentFace name={agent.name} keyed={agent.keyed} size="lg" className="sm:size-14" />
          <div className="min-w-0">
            <h1 className="text-[1.65rem] leading-tight font-semibold tracking-[-0.035em] wrap-anywhere sm:text-[2.125rem]">{agent.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
              {agent.keyed ? "API key" : "App sign-in"} · {live && <LiveDot />}
              <span>{agent.lastCallAt ? `Last call ${relative(agent.lastCallAt)}` : "No calls yet"}</span>
            </p>
          </div>
        </div>
      </div>
      <AgentGrants agent={agent} connected={state.counts.mailboxes} />
      <AgentHooks clientId={agent.clientId} />
      {!agent.calls && agent.mailboxes > 0 && !state.paused && <FirstCall clientId={agent.clientId} />}
      {!!agent.calls && (
        <section>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="section-title">Recent activity</h2>
            <Link className="text-link text-sm" to={activity}>View all <ArrowRightIcon className="size-4" /></Link>
          </div>
          <p className="mt-1.5 mb-3 text-sm text-muted-foreground tabular-nums">
            Last {agent.days} days · {many(agent.calls, "call")} ({agent.today} today) · {many(agent.sent, "email")} sent · {agent.refused} blocked
          </p>
          <ol className="border-t">{agent.latest.map((row) => <CallRow key={row.id} row={row} day={dayOf(row.at)} />)}</ol>
        </section>
      )}
      <div className="divide-y border-y">
        <details>
          <summary className="disclosure"><KeyRoundIcon /> {agent.keyed ? "Key and setup" : "App setup"} <ChevronDownIcon /></summary>
          <div className="max-w-2xl space-y-4 pb-6 text-sm text-muted-foreground">
            {agent.keyed ? <>
              <p>Keys are shown once. Replace a lost or exposed key to invalidate it immediately. Permissions stay the same.</p>
              <NewKey agent={agent} mcpUrl={state.mcpUrl} />
              <KeySetup mcpUrl={state.mcpUrl} />
            </> : signInSteps(state.mcpUrl)}
          </div>
        </details>
        <details>
          <summary className="disclosure"><Trash2Icon /> {agent.keyed ? "Rename or remove" : "Remove agent"} <ChevronDownIcon /></summary>
          <div className="flex flex-wrap gap-3 pb-5">
            {agent.keyed && <RenameAgent agent={agent} />}
            <RemoveAgent agent={agent} />
          </div>
        </details>
      </div>
    </div>
  )
}

function RemoveAgent({ agent }: { agent: AgentPage }) {
  const [open, setOpen] = useState(false)
  const remove = useRemoveAgent()
  const navigate = useNavigate()
  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)} className="self-start sm:self-auto">
        <Trash2Icon data-icon="inline-start" />
        Remove agent
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {agent.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This agent will lose access to every mailbox immediately. Pending requests will be dropped.{" "}
              {agent.keyed ? "Its key stops working." : "It will be signed out. Reconnect from your app to add it again."} Its past activity stays in the list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(agent.clientId, {
                  onSuccess: () => {
                    toast.add({ type: "success", title: `${agent.name} was removed` })
                    navigate("/panel/agents")
                  },
                  onError: (error) => toast.add({ type: "error", title: "Not removed", description: saidOf(error) }),
                })
              }
            >
              {remove.isPending ? <Spinner data-icon="inline-start" /> : null}
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
