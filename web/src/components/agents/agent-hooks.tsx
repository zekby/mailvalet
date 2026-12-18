// The webhooks an agent holds: the mailbox each listens to, where its posts go (the host only), and when it ends unless the agent
// renews it. Revoking one ends it at once with the posts that wait; the agent may ask again while it still has the mailbox.
import { WebhookIcon } from "lucide-react"
import { useState } from "react"
import { LoadError } from "@/components/bits"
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useAgentHooks, useRevokeHook } from "@/lib/controls-queries"
import { relative, when } from "@/lib/time"
import type { HookView } from "../../../../src/panel/types.ts"

export function AgentHooks({ clientId }: { clientId: string }) {
  const hooks = useAgentHooks(clientId)
  if (hooks.isError) return <LoadError error={hooks.error} retry={() => hooks.refetch()} />
  if (hooks.isPending || hooks.data.rows.length === 0) return null
  return (
    <section>
      <h2 className="section-title">Webhooks</h2>
      <p className="mt-1.5 mb-3 text-sm text-muted-foreground">Where this agent hears of new mail. Each ends by itself unless the agent renews it.</p>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {hooks.data.rows.map((row) => <HookLine key={row.id} clientId={clientId} row={row} />)}
      </ul>
    </section>
  )
}

function HookLine({ clientId, row }: { clientId: string; row: HookView }) {
  const [asking, setAsking] = useState(false)
  const revoke = useRevokeHook(clientId)
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-sm sm:px-5">
      <WebhookIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="font-medium wrap-anywhere">{row.host}</p>
        <p className="mt-0.5 text-[0.8125rem] text-muted-foreground wrap-anywhere">
          New mail in {row.mailbox} · <span title={when(row.expiresAt)}>ends {relative(row.expiresAt)}</span>
        </p>
      </div>
      <Button size="sm" variant="outline" onClick={() => setAsking(true)} aria-label={`Revoke the webhook to ${row.host}`}>
        Revoke
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">Revoke the webhook to {row.host}?</AlertDialogTitle>
            <AlertDialogDescription>It hears nothing more, and posts that wait to go again are dropped. The agent can ask for a new one while it has access to {row.mailbox}.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() =>
                revoke.mutate(row.id, {
                  onSuccess: () => {
                    setAsking(false)
                    toast.add({ type: "success", title: "Webhook revoked" })
                  },
                  onError: (error) => toast.add({ type: "error", title: "Not revoked", description: saidOf(error) }),
                })
              }
            >
              {revoke.isPending ? <Spinner data-icon="inline-start" /> : null}
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}
