// Adding an own domain: its name, then its setup (domain-setup.tsx), which warns when its mail already goes elsewhere.
import { TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useAddDomain } from "@/lib/domain-queries"

const NAME_MAX = 253

export function AddDomainDialog({ onOpenChange, onAdded }: { onOpenChange: (open: boolean) => void; onAdded: (id: string) => void }) {
  const [name, setName] = useState("")
  const add = useAddDomain()
  const submit = () => {
    if (!name.trim() || add.isPending) return
    add.mutate({ name: name.trim().toLowerCase() }, { onSuccess: (view) => onAdded(view.id) })
  }
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a domain</DialogTitle>
          <DialogDescription>Agents get addresses on it. Next you pick how its mail comes in and add a few DNS records.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FieldGroup>
            {add.isError ? (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>Not added</AlertTitle>
                <AlertDescription>{saidOf(add.error)}</AlertDescription>
              </Alert>
            ) : null}
            <Field>
              <FieldLabel htmlFor="domain-name">Domain</FieldLabel>
              <Input
                id="domain-name"
                required
                autoFocus
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                maxLength={NAME_MAX}
                placeholder="agents.example.com"
                className="font-mono"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldDescription>A subdomain keeps your own mail where it is: agents.example.com rather than example.com.</FieldDescription>
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={add.isPending || !name.trim()}>
                {add.isPending ? <Spinner data-icon="inline-start" /> : null}
                Add and set up
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  )
}
