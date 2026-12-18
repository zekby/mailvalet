// Making an agent inbox, or changing who may write to one.
import { TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { PatternInput } from "@/components/grant/pattern-input"
import { ToggleRule } from "@/components/grant/rule-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useChangeInbox, useNewInbox } from "@/lib/queries"
import { ACCEPT } from "../../../../src/gate/accept.ts"
import type { Accept, InboxRow, Inboxes } from "../../../../src/panel/types.ts"

/** What stops a save: the Worker's own ACCEPT schema. "Only these senders" on with nobody named is a problem, never "anyone". */
function problemOf(accept: Accept): string | undefined {
  if (accept.from !== undefined && accept.from.length === 0) return "Name at least one sender, or turn this off."
  const checked = ACCEPT.safeParse(accept)
  return checked.success ? undefined : (checked.error.issues[0]?.message ?? "Check the senders.")
}

function AcceptFields({ accept, onChange, problem }: { accept: Accept; onChange: (next: Accept) => void; problem: string | undefined }) {
  const only = accept.from !== undefined
  return (
    <>
      <ToggleRule
        id="inbox-verified"
        title="Only senders that pass DMARC"
        description="Cloudflare checks the sender's domain. Mail it cannot check is turned away."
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

export function NewInboxDialog({ inboxes, onOpenChange }: { inboxes: Inboxes; onOpenChange: (open: boolean) => void }) {
  const [local, setLocal] = useState("")
  const [domain, setDomain] = useState(inboxes.domains[0] ?? "")
  const [landing, setLanding] = useState(inboxes.landings[0]?.id ?? "")
  const [accept, setAccept] = useState<Accept>({ verified: true })
  const make = useNewInbox()
  const address = `${local.trim().toLowerCase()}@${domain}`
  const problem = problemOf(accept)
  const submit = () => {
    if (!local.trim() || !landing || problem || make.isPending) return
    make.mutate(
      { address, landing, accept },
      {
        onSuccess: () => {
          toast.add({ type: "success", title: "Agent inbox made", description: address })
          onOpenChange(false)
        },
      },
    )
  }
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add an agent inbox</DialogTitle>
          <DialogDescription>An address of its own for agents. Its mail is written into a new folder of the mailbox you pick; agents with access see only that mail.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FieldGroup>
            {make.isError ? (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>Not made</AlertTitle>
                <AlertDescription>{saidOf(make.error)}</AlertDescription>
              </Alert>
            ) : null}
            <Field>
              <FieldLabel htmlFor="inbox-local">Address</FieldLabel>
              <div className="flex items-center gap-2">
                <Input id="inbox-local" required maxLength={64} placeholder="billing-bot" value={local} onChange={(event) => setLocal(event.target.value)} />
                <span className="text-sm text-muted-foreground">@</span>
                <Select items={inboxes.domains.map((one) => ({ value: one, label: one }))} value={domain} onValueChange={(next) => typeof next === "string" && setDomain(next)}>
                  <SelectTrigger aria-label="Domain" className="max-w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {inboxes.domains.map((one) => (
                        <SelectItem key={one} value={one}>
                          {one}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </Field>
            <Field>
              <FieldLabel>Lands in</FieldLabel>
              <Select items={inboxes.landings.map((one) => ({ value: one.id, label: one.name }))} value={landing} onValueChange={(next) => typeof next === "string" && setLanding(next)}>
                <SelectTrigger aria-label="Landing mailbox">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {inboxes.landings.map((one) => (
                      <SelectItem key={one.id} value={one.id}>
                        {one.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>A mailbox you keep for agents is best: then Mailvalet holds no password of your own mail.</FieldDescription>
            </Field>
            <AcceptFields accept={accept} onChange={setAccept} problem={problem} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={make.isPending || !local.trim() || !landing || problem !== undefined}>
                {make.isPending ? <Spinner data-icon="inline-start" /> : null}
                Add inbox
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AcceptDialog({ row, onOpenChange }: { row: InboxRow; onOpenChange: (open: boolean) => void }) {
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
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-lg">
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
