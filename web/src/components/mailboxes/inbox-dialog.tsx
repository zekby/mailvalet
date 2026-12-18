// Making an agent inbox: its address on one of the domains the person may use (their own proven ones, then the copy's shared
// ones), the connected mailbox its mail lands in, and who may write to it.
import { PlusIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { AcceptFields, problemOf } from "@/components/mailboxes/inbox-senders"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useNewInbox } from "@/lib/domain-queries"
import { many } from "@/lib/numbers"
import type { Accept, Inboxes } from "../../../../src/panel/types.ts"

const LOCAL_MAX = 64

type Props = {
  inboxes: Inboxes
  /** The copy's shared domains: inboxes there only reply, and a person may have `sharedMax` of them. */
  shared: string[]
  sharedMax: number
  /** Opens connecting a mailbox, for a person with none to land mail in. */
  onConnect: () => void
  onOpenChange: (open: boolean) => void
}

function DomainGroup({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) return null
  return (
    <SelectGroup>
      <SelectLabel>{label}</SelectLabel>
      {names.map((one) => (
        <SelectItem key={one} value={one}>
          {one}
        </SelectItem>
      ))}
    </SelectGroup>
  )
}

export function NewInboxDialog({ inboxes, shared, sharedMax, onConnect, onOpenChange }: Props) {
  const own = inboxes.domains.filter((one) => !shared.includes(one))
  const onShared = inboxes.domains.filter((one) => shared.includes(one))
  const [local, setLocal] = useState("")
  const [picked, setPicked] = useState(own[0] ?? onShared[0] ?? "")
  const [chosen, setChosen] = useState("")
  const [accept, setAccept] = useState<Accept>({ verified: true })
  const make = useNewInbox()
  // A mailbox connected while this is open shows up here, and is the one taken until another is chosen.
  const landing = inboxes.landings.some((one) => one.id === chosen) ? chosen : (inboxes.landings[0]?.id ?? "")
  const address = `${local.trim().toLowerCase()}@${picked}`
  const problem = problemOf(accept)
  const ready = local.trim() !== "" && picked !== "" && landing !== "" && problem === undefined
  const submit = () => {
    if (!ready || make.isPending) return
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
      <DialogContent className="sm:max-w-lg">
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
                <Input id="inbox-local" required autoComplete="off" spellCheck={false} maxLength={LOCAL_MAX} placeholder="billing-bot" className="font-mono" value={local} onChange={(event) => setLocal(event.target.value)} />
                <span className="text-sm text-muted-foreground">@</span>
                <Select items={inboxes.domains.map((one) => ({ value: one, label: one }))} value={picked} onValueChange={(next) => typeof next === "string" && setPicked(next)}>
                  <SelectTrigger aria-label="Domain" className="max-w-56 font-mono">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <DomainGroup label="Your domains" names={own} />
                    <DomainGroup label="Shared, replies only" names={onShared} />
                  </SelectContent>
                </Select>
              </div>
              {shared.includes(picked) ? (
                <FieldDescription>
                  A shared domain: the inbox only replies, to the verified sender of the mail it answers. You can have {many(sharedMax, "inbox", "inboxes")} on shared domains.
                </FieldDescription>
              ) : null}
            </Field>
            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>Lands in</FieldLabel>
                <Button type="button" size="xs" variant="ghost" onClick={onConnect}>
                  <PlusIcon data-icon="inline-start" /> Connect a mailbox
                </Button>
              </div>
              {inboxes.landings.length > 0 ? (
                <Select items={inboxes.landings.map((one) => ({ value: one.id, label: one.name }))} value={landing} onValueChange={(next) => typeof next === "string" && setChosen(next)}>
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
              ) : (
                <p className="text-sm text-muted-foreground">No mailbox connected yet. Connect one for its mail to land in.</p>
              )}
              <FieldDescription>A mailbox you keep for agents is best: then Mailvalet holds no password of your own mail.</FieldDescription>
            </Field>
            <AcceptFields accept={accept} onChange={setAccept} problem={problem} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={make.isPending || !ready}>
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
