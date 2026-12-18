// Agent inboxes on the Mailboxes view: addresses of their own for agents, on the domains this copy takes mail for (src/gate/).
// Shown only when the person may make one or has one.
import { EllipsisIcon, InboxIcon, PlusIcon, ShieldCheckIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { AcceptDialog, NewInboxDialog } from "@/components/mailboxes/inbox-dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { count, many } from "@/lib/numbers"
import { useInboxes, useRemoveInbox } from "@/lib/queries"
import type { InboxRow } from "../../../../src/panel/types.ts"

const PROBLEM: Record<NonNullable<InboxRow["problem"]>, string> = {
  reconnect: "Its mailbox needs connecting again",
  rule: "Its sender rule does not fit: no mail is let in",
}

function InboxLine({ row }: { row: InboxRow }) {
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const remove = useRemoveInbox()
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 text-sm lg:px-6">
      <InboxIcon aria-hidden="true" className="size-5 text-muted-foreground" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="font-semibold">{row.address}</p>
        <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">Lands in {row.landing.address}</p>
      </div>
      {row.problem ? (
        <span className="flex items-center gap-1.5 text-[0.8125rem] font-medium text-warning">
          <TriangleAlertIcon className="size-4" /> {PROBLEM[row.problem]}
        </span>
      ) : (
        <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
          {count(row.taken)} in, {count(row.turnedAway)} turned away · 24 hours
        </span>
      )}
      <span className="text-[0.8125rem]">{many(row.agents, "agent")}</span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.address}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setEditing(true)}><ShieldCheckIcon /> Who may write to it</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setRemoving(true)}><Trash2Icon /> Remove inbox</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {editing ? <AcceptDialog row={row} onOpenChange={setEditing} /> : null}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">Remove {row.address}?</AlertDialogTitle>
            <AlertDialogDescription>
              Agents with access lose it at once, and mail to the address is turned away. Its folder and the mail in it stay in {row.landing.address}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(row.id, {
                  onSuccess: () => toast.add({ type: "success", title: `${row.address} was removed` }),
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
    </li>
  )
}

export function InboxesSection() {
  const inboxes = useInboxes()
  const [adding, setAdding] = useState(false)
  if (!inboxes.data || (inboxes.data.domains.length === 0 && inboxes.data.rows.length === 0)) return null
  const { rows, domains, landings, max, sends } = inboxes.data
  const canAdd = domains.length > 0 && landings.length > 0 && rows.length < max
  return (
    <section className="mt-10 flex flex-col gap-4" aria-labelledby="inboxes-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="inboxes-title" className="text-lg font-semibold">Agent inboxes</h2>
          <p className="text-sm text-muted-foreground">
            Addresses of their own for agents. Only mail Cloudflare hands to Mailvalet for the address is shown, nothing else of the mailbox it lands in.
            {sends ? "" : " On this copy they read and draft; they do not send."}
          </p>
        </div>
        <Button variant="outline" onClick={() => setAdding(true)} disabled={!canAdd}>
          <PlusIcon data-icon="inline-start" /> Add an agent inbox
        </Button>
      </div>
      {rows.length > 0 ? (
        <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
          {rows.map((row) => <InboxLine key={row.id} row={row} />)}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{landings.length === 0 ? "Connect a mailbox first: an inbox's mail lands in one." : "None yet."}</p>
      )}
      {adding ? <NewInboxDialog inboxes={inboxes.data} onOpenChange={setAdding} /> : null}
    </section>
  )
}
