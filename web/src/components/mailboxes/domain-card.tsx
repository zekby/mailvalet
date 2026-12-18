// One of the person's own domains on the Domains tab: its three states, how its mail comes in and goes out, and what to do next.
import { RefreshCwIcon, SendIcon, SettingsIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { StatePill } from "@/components/mailboxes/state-pill"
import { Badge } from "@/components/ui/badge"
import { saidOf } from "@/lib/api"
import { useRemoveDomain, useVerifyDomain } from "@/lib/domain-queries"
import { carrierLabel, OUTCOME, OWNERSHIP, PROVIDER, RECEIVING, sendingState, type Tone } from "@/lib/domain-words"
import { many } from "@/lib/numbers"
import { relative } from "@/lib/time"
import type { DomainRow } from "../../../../src/panel/types.ts"

const TOAST: Record<Exclude<Tone, "idle">, "success" | "warning" | "error"> = { ok: "success", wait: "warning", bad: "error" }

/** Checks the domain's DNS now and says what was found. */
function useCheck() {
  const verify = useVerifyDomain()
  const check = (row: Pick<DomainRow, "id" | "name">) =>
    verify.mutate(row.id, {
      onSuccess: ({ outcome }) => toast.add({ type: TOAST[OUTCOME[outcome].tone], title: OUTCOME[outcome].title, description: OUTCOME[outcome].said }),
      onError: (error) => toast.add({ type: "error", title: `${row.name} was not checked`, description: saidOf(error) }),
    })
  return { check, verify }
}

type Props = { row: DomainRow; onSetup: () => void; onSending: () => void }

export function DomainCard({ row, onSetup, onSending }: Props) {
  const { check, verify } = useCheck()
  const [removing, setRemoving] = useState(false)
  const out = sendingState(row)
  return (
    <li className="flex flex-col gap-3 rounded-2xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="font-mono text-[0.9375rem] font-semibold wrap-anywhere">{row.name}</p>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline">In: {PROVIDER[row.provider].label}</Badge>
          <Badge variant="outline">Out: {carrierLabel(row)}</Badge>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <StatePill label="Ownership" tone={OWNERSHIP[row.ownership].tone} value={OWNERSHIP[row.ownership].label} />
        <StatePill label="Receiving" tone={RECEIVING[row.receiving].tone} value={RECEIVING[row.receiving].label} />
        <StatePill label="Sending" tone={out.tone} value={out.label} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[0.8125rem] text-muted-foreground">
          {many(row.inboxes, "agent inbox", "agent inboxes")} · {row.checkedAt ? `Checked ${relative(row.checkedAt)}` : "Not checked yet"}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant={row.ownership === "verified" && row.receiving === "ready" ? "outline" : "default"} onClick={onSetup}>
            <SettingsIcon data-icon="inline-start" /> Setup & DNS
          </Button>
          <Button size="xs" variant="outline" onClick={() => check(row)} disabled={verify.isPending}>
            {verify.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />} Verify DNS
          </Button>
          <Button size="xs" variant="outline" onClick={onSending}>
            <SendIcon data-icon="inline-start" /> Sending
          </Button>
          <Button size="xs" variant="ghost" className="text-destructive" onClick={() => setRemoving(true)}>
            <Trash2Icon data-icon="inline-start" /> Remove
          </Button>
        </div>
      </div>
      {removing ? <RemoveDomain row={row} onOpenChange={setRemoving} /> : null}
    </li>
  )
}

function RemoveDomain({ row, onOpenChange }: { row: DomainRow; onOpenChange: (open: boolean) => void }) {
  const remove = useRemoveDomain()
  return (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">Remove {row.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {row.inboxes > 0 ? `Its ${many(row.inboxes, "agent inbox", "agent inboxes")} go too, with every agent's access to them. ` : ""}
            Mail already in your mailboxes stays. Take its records out of DNS yourself if you no longer need them.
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
                  toast.add({ type: "success", title: `${row.name} was removed` })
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
