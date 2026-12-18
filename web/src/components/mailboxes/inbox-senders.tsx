// Who may write to an agent inbox: the fields of its sender rule, and the dialog that changes it.
import { useState } from "react"
import { PatternInput } from "@/components/grant/pattern-input"
import { ToggleRule } from "@/components/grant/rule-fields"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useChangeInbox } from "@/lib/domain-queries"
import { count } from "@/lib/numbers"
import { ACCEPT } from "../../../../src/gate/accept.ts"
import type { Accept, InboxRow } from "../../../../src/panel/types.ts"

const NAMED_SHOWN = 2

/** What stops a save: the Worker's own ACCEPT schema. "Only these senders" on with nobody named is a problem, never "anyone". */
export function problemOf(accept: Accept): string | undefined {
  if (accept.from !== undefined && accept.from.length === 0) return "Name at least one sender, or turn this off."
  const checked = ACCEPT.safeParse(accept)
  return checked.success ? undefined : (checked.error.issues[0]?.message ?? "Check the senders.")
}

/** The rule in a few words: "Verified senders", "Only *@shop.com and 2 more, up to 50 an hour". */
export function sendersLine(accept: Accept | null): string {
  if (!accept) return "No sender rule that fits"
  const from = accept.from ?? []
  const more = from.length > NAMED_SHOWN ? ` and ${count(from.length - NAMED_SHOWN)} more` : ""
  const who = from.length > 0 ? `Only ${from.slice(0, NAMED_SHOWN).join(", ")}${more}` : accept.verified === false ? "Anyone" : "Verified senders"
  return accept.perHour ? `${who}, up to ${count(accept.perHour)} an hour` : who
}

export function AcceptFields({ accept, onChange, problem }: { accept: Accept; onChange: (next: Accept) => void; problem: string | undefined }) {
  const only = accept.from !== undefined
  return (
    <>
      <ToggleRule
        id="inbox-verified"
        title="Only senders that pass DMARC"
        description="The sender's domain is checked. Mail that cannot be checked is turned away."
        checked={accept.verified !== false}
        onChange={(on) => onChange({ ...accept, verified: on })}
      />
      <ToggleRule
        id="inbox-senders"
        title="Only these senders"
        description="A sender counts only when its DMARC passes."
        checked={only}
        onChange={(on) => onChange({ ...accept, from: on ? [] : undefined })}
      />
      {only ? <PatternInput label="Senders" placeholder="billing@shop.com or *@shop.com" value={accept.from ?? []} onChange={(from) => onChange({ ...accept, from })} problem={problem} /> : null}
    </>
  )
}

export function SendersDialog({ row, onOpenChange }: { row: InboxRow; onOpenChange: (open: boolean) => void }) {
  const [accept, setAccept] = useState<Accept>(row.accept ?? { verified: true })
  const change = useChangeInbox()
  const problem = problemOf(accept)
  const save = () =>
    change.mutate(
      { id: row.id, accept },
      {
        onSuccess: () => {
          toast.add({ type: "success", title: "Saved", description: row.address })
          onOpenChange(false)
        },
        onError: (error) => toast.add({ type: "error", title: "Not saved", description: saidOf(error) }),
      },
    )
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">Who may write to {row.address}</DialogTitle>
          <DialogDescription>Mail that does not fit is turned away before it reaches your mailbox.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <AcceptFields accept={accept} onChange={setAccept} problem={problem} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={change.isPending || problem !== undefined} onClick={save}>
              {change.isPending ? <Spinner data-icon="inline-start" /> : null}
              Save
            </Button>
          </DialogFooter>
        </FieldGroup>
      </DialogContent>
    </Dialog>
  )
}
