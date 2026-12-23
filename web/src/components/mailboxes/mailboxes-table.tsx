// The rows of the mailboxes list, with a live check, its folders and addresses, a new login, and removing one.
import { ActivityIcon, EllipsisIcon, FolderTreeIcon, KeyRoundIcon, MegaphoneIcon, PlugZapIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { cn } from "cn"
import { AgentFace, MailboxFace } from "@/components/face"
import { Week } from "@/components/overview/overview-charts"
import { Pager } from "@/components/list-bits"
import { MailboxShape } from "@/components/mailboxes/mailbox-shape"
import { OutreachDialog, outreachSaid } from "@/components/mailboxes/outreach-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useTestMailbox } from "@/lib/controls-queries"
import { count, many } from "@/lib/numbers"
import { useRemoveMailbox } from "@/lib/queries"
import type { MailboxesPage, MailboxRow } from "../../../../src/panel/types.ts"

type Props = { page: MailboxesPage; waiting: boolean; clear: () => void; toPage: (page: number) => void; reconnect: (row: MailboxRow) => void }

/** `waiting`: the rows shown are of the choice before, while the new ones load. */
export function MailboxesTable({ page, waiting, clear, toPage, reconnect }: Props) {
  if (page.rows.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No matching mailboxes</EmptyTitle>
          <EmptyDescription>Try another address or clear your filters.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={clear}>
            Show every mailbox
          </Button>
        </EmptyContent>
      </Empty>
    )
  }
  return (
    <div className={cn("flex flex-col gap-4 transition-opacity", waiting && "opacity-60")}>
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className={cn(columns, "border-b bg-muted/40 py-3 text-xs font-medium text-muted-foreground max-md:hidden")}>
          <span>Mailbox</span><span>Status</span><span>Agent access</span><span>Calls · 7 days</span>
        </div>
        <ul className="divide-y">
          {page.rows.map((row) => <MailboxLine key={row.id} row={row} reconnect={() => reconnect(row)} />)}
        </ul>
      </div>
      <Pager page={page.page} size={page.size} shown={page.rows.length} total={page.total} toPage={toPage} />
    </div>
  )
}

const columns = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 md:grid-cols-[minmax(0,1.7fr)_8rem_minmax(0,1fr)_6.75rem_2.25rem] lg:px-6"

function MailboxLine({ row, reconnect }: { row: MailboxRow; reconnect: () => void }) {
  const calls = row.calls.reduce((sum, day) => sum + day, 0)
  const activity = `/panel/activity?mailbox=${encodeURIComponent(row.id)}`
  const [open, setOpen] = useState(false)
  const [looking, setLooking] = useState(false)
  const [limiting, setLimiting] = useState(false)
  const limited = outreachSaid(row.outreach)
  const remove = useRemoveMailbox()
  const test = useTestMailbox()
  const check = () =>
    test.mutate(row.id, {
      onSuccess: (found) => toast.add({ type: "success", title: `${row.address} works`, description: `${many(found.folders, "folder")} and ${many(found.addresses, "sending address", "sending addresses")} found.` }),
      onError: (error) => toast.add({ type: "error", title: `${row.address} did not answer as it should`, description: saidOf(error) }),
    })
  return (
    <li className={cn(columns, "py-4 text-sm")}>
      <div className="flex items-center gap-3">
        <MailboxFace address={row.address} server={row.server} className="size-9" />
        <div className="min-w-0 wrap-anywhere">
          <p className="font-semibold">{row.address}</p>
          <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{row.server}{limited ? ` · ${limited}` : ""}</p>
        </div>
      </div>
      {row.problem ? (
        <Button className="justify-self-start text-warning max-md:ml-12" variant="outline" size="sm" onClick={reconnect} aria-label={`Reconnect ${row.address}`}>
          <TriangleAlertIcon /> Reconnect
        </Button>
      ) : (
        <span className="flex items-center gap-2 text-[0.8125rem] font-medium text-success max-md:ml-12">
          <span className="size-1.5 rounded-full bg-current" /> Connected
        </span>
      )}
      <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] max-md:col-span-2 max-md:ml-12">
        {row.faces.map((face) => (
          <Link to={`/panel/agents/${encodeURIComponent(face.clientId)}`} key={face.clientId} aria-label={face.name} title={face.name} className="hover:opacity-80">
            <AgentFace name={face.name} size="sm" className="size-6" />
          </Link>
        ))}
        {many(row.agents, "agent")}
      </div>
      <Link to={activity} aria-label={`${many(calls, "call")} in 7 days for ${row.address}`} className="flex w-fit items-center gap-2 tabular-nums hover:text-primary hover:underline max-md:hidden"><Week calls={row.calls} />{count(calls)}</Link>
      <div className="max-md:col-start-2 max-md:row-start-1">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.address}`} />}>
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem render={<Link to={activity} />}><ActivityIcon /> View activity</DropdownMenuItem>
            <DropdownMenuItem disabled={test.isPending} onClick={check}><PlugZapIcon /> Test connection</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setLooking(true)}><FolderTreeIcon /> Folders &amp; addresses</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setLimiting(true)}><MegaphoneIcon /> Outreach limits</DropdownMenuItem>
            <DropdownMenuItem onClick={reconnect}><KeyRoundIcon /> {row.problem ? "Reconnect" : "Update login"}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setOpen(true)}><Trash2Icon /> Remove mailbox</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <MailboxShape id={row.id} address={row.address} open={looking} close={() => setLooking(false)} />
      {limiting ? <OutreachDialog id={row.id} address={row.address} limits={row.outreach} onOpenChange={setLimiting} /> : null}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">Remove {row.address}?</AlertDialogTitle>
            <AlertDialogDescription>
              {row.agents > 0 ? `${row.agents === 1 ? "The agent" : `All ${count(row.agents)} agents`} with access lose it at once. An agent that signed in itself and has no other mailbox is signed out. ` : ""}
              {row.inboxes > 0 ? `${row.inboxes === 1 ? "The agent inbox that lands" : `The ${count(row.inboxes)} agent inboxes that land`} here ${row.inboxes === 1 ? "is" : "are"} removed too, with every agent's access to ${row.inboxes === 1 ? "it" : "them"}. ` : ""}
              Mailvalet deletes the app password. Your email stays on your provider’s server.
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
