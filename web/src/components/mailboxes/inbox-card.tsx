// One agent inbox on the Agent inboxes tab: where it lands, who may write to it, what it holds now, and a switch that pauses it.
import { ArrowRightLeftIcon, MegaphoneIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { MoveDialog } from "@/components/mailboxes/inbox-move"
import { SendersDialog, sendersLine } from "@/components/mailboxes/inbox-senders"
import { OutreachDialog, outreachSaid } from "@/components/mailboxes/outreach-dialog"
import { StatePill } from "@/components/mailboxes/state-pill"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useChangeInbox, useRemoveInbox } from "@/lib/domain-queries"
import type { Said } from "@/lib/domain-words"
import { count, many } from "@/lib/numbers"
import type { InboxRow, Named } from "../../../../src/panel/types.ts"

const PROBLEM: Record<NonNullable<InboxRow["problem"]>, string> = {
  reconnect: "Its mailbox needs connecting again",
  rule: "Its sender rule does not fit: no mail is let in",
}

/** What the inbox holds now, as pills: closed, paused, read and draft only, on a shared domain, a problem. */
function statesOf(row: InboxRow): Said[] {
  if (!row.hold) return [{ tone: "bad", label: "Closed: its domain no longer holds it" }]
  const states: Said[] = []
  if (row.hold.paused) states.push({ tone: "idle", label: "Paused: no mail in, none out" })
  else if (!row.hold.sends) states.push({ tone: "idle", label: "Read & draft only" })
  else states.push({ tone: "ok", label: "Takes mail and sends" })
  if (row.hold.kind === "shared") states.push({ tone: "idle", label: "Shared domain, replies only" })
  const limited = outreachSaid(row.outreach)
  if (limited) states.push({ tone: row.outreach ? "idle" : "wait", label: limited })
  if (row.problem) states.push({ tone: "wait", label: PROBLEM[row.problem] })
  return states
}

type Open = "move" | "senders" | "outreach" | "remove" | null

export function InboxCard({ row, landings }: { row: InboxRow; landings: Named[] }) {
  const [open, setOpen] = useState<Open>(null)
  const change = useChangeInbox()
  const close = (next: boolean) => !next && setOpen(null)
  const pause = (on: boolean) =>
    change.mutate(
      { id: row.id, paused: !on },
      {
        onSuccess: () => toast.add({ type: "success", title: on ? "Resumed" : "Paused", description: row.address }),
        onError: (error) => toast.add({ type: "error", title: "Not changed", description: saidOf(error) }),
      },
    )
  return (
    <li className="flex flex-col gap-3 rounded-2xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 font-mono text-[0.9375rem] font-semibold wrap-anywhere">{row.address}</p>
        {row.hold ? (
          <label className="flex items-center gap-2 text-xs font-medium">
            <Switch size="sm" checked={!row.hold.paused} disabled={change.isPending} onCheckedChange={pause} aria-label={`Take mail at ${row.address}`} />
            {row.hold.paused ? "Paused" : "Active"}
          </label>
        ) : null}
      </div>
      <p className="text-[0.8125rem] text-muted-foreground wrap-anywhere">
        Lands in <span className="font-medium text-foreground">{row.landing.address}</span> · {sendersLine(row.accept)}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {statesOf(row).map((state) => (
          <StatePill key={state.label} tone={state.tone} value={state.label} />
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[0.8125rem] text-muted-foreground tabular-nums">
          {count(row.taken)} in, {count(row.turnedAway)} turned away · 24 hours · {many(row.agents, "agent")}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant="outline" disabled={landings.length < 2} onClick={() => setOpen("move")}>
            <ArrowRightLeftIcon data-icon="inline-start" /> Move
          </Button>
          <Button size="xs" variant="outline" onClick={() => setOpen("senders")}>
            <ShieldCheckIcon data-icon="inline-start" /> Senders
          </Button>
          {/* On a shared domain an inbox only answers, so it has no outreach to limit. */}
          {row.hold?.kind === "shared" ? null : (
            <Button size="xs" variant="outline" onClick={() => setOpen("outreach")}>
              <MegaphoneIcon data-icon="inline-start" /> Outreach
            </Button>
          )}
          <Button size="xs" variant="ghost" className="text-destructive" onClick={() => setOpen("remove")}>
            <Trash2Icon data-icon="inline-start" /> Remove
          </Button>
        </div>
      </div>
      {open === "move" ? <MoveDialog row={row} landings={landings} onOpenChange={close} /> : null}
      {open === "senders" ? <SendersDialog row={row} onOpenChange={close} /> : null}
      {open === "outreach" ? <OutreachDialog id={row.id} address={row.address} limits={row.outreach} onOpenChange={close} /> : null}
      {open === "remove" ? <RemoveInbox row={row} onOpenChange={close} /> : null}
    </li>
  )
}

function RemoveInbox({ row, onOpenChange }: { row: InboxRow; onOpenChange: (open: boolean) => void }) {
  const remove = useRemoveInbox()
  return (
    <AlertDialog open onOpenChange={onOpenChange}>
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
                onSuccess: () => {
                  toast.add({ type: "success", title: `${row.address} was removed` })
                  onOpenChange(false)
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
  )
}
