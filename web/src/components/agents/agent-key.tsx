// What only a key agent has: a name the person gave it, and a key the person can replace.
import { KeyRoundIcon, PencilIcon } from "lucide-react"
import { useState } from "react"
import { CopyField } from "@/components/bits"
import { KeySetup } from "@/components/mailboxes/connect-help"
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useRenameAgent, useRenewKey } from "@/lib/queries"
import { NAME_MAX } from "../../../../src/auth/agent-keys.ts"
import type { AgentName } from "../../../../src/panel/types.ts"

export function RenameAgent({ agent }: { agent: AgentName }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(agent.name)
  const rename = useRenameAgent()
  const change = (next: boolean) => {
    setOpen(next)
    if (!next) return
    setName(agent.name)
    rename.reset()
  }
  return (
    <>
      <Button variant="outline" onClick={() => change(true)} className="self-start sm:self-auto">
        <PencilIcon data-icon="inline-start" />
        Rename
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename {agent.name}</DialogTitle>
            <DialogDescription>Only you see this name. Its key and its access stay as they are.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              rename.mutate(
                { clientId: agent.clientId, name: name.trim() },
                {
                  onSuccess: () => {
                    toast.add({ type: "success", title: "Renamed" })
                    setOpen(false)
                  },
                },
              )
            }}
          >
            <FieldGroup>
              <Field data-invalid={rename.isError || undefined}>
                <FieldLabel htmlFor="agent-rename">Name</FieldLabel>
                <Input id="agent-rename" value={name} onChange={(event) => setName(event.target.value)} maxLength={NAME_MAX} required autoComplete="off" />
                {rename.isError ? <FieldError>{saidOf(rename.error)}</FieldError> : null}
              </Field>
              <DialogFooter>
                <Button type="submit" disabled={!name.trim() || name.trim() === agent.name || rename.isPending}>
                  {rename.isPending ? <Spinner data-icon="inline-start" /> : null}
                  Save the name
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function NewKey({ agent, mcpUrl }: { agent: AgentName; mcpUrl: string }) {
  const [asking, setAsking] = useState(false)
  const [key, setKey] = useState<string | null>(null)
  const renew = useRenewKey()
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
        <KeyRoundIcon data-icon="inline-start" />
        Make a new key
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make a new key for {agent.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The key it uses now stops working at once. Its access stays as it is. Put the new key into the app to let it in again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep the key</AlertDialogCancel>
            <AlertDialogAction
              disabled={renew.isPending}
              onClick={() =>
                renew.mutate(agent.clientId, {
                  onSuccess: (made) => {
                    setAsking(false)
                    setKey(made.key)
                  },
                  onError: (error) => toast.add({ type: "error", title: "No new key was made", description: saidOf(error) }),
                })
              }
            >
              {renew.isPending ? <Spinner data-icon="inline-start" /> : null}
              Make a new key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={key !== null} onOpenChange={(open) => (open ? undefined : setKey(null))}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>The new key for {agent.name}</DialogTitle>
            <DialogDescription>Copy it now. It is shown this once and kept nowhere.</DialogDescription>
          </DialogHeader>
          {key ? (
            <div className="flex min-w-0 flex-col gap-4">
              <CopyField value={key} label="key" secret />
              <KeySetup mcpUrl={mcpUrl} keyValue={key} />
            </div>
          ) : null}
          <DialogFooter>
            <Button onClick={() => setKey(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
