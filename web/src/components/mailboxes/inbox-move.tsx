// Moving an agent inbox to another connected mailbox: its folder is made there first, and new mail lands there.
import { TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useChangeInbox } from "@/lib/domain-queries"
import type { InboxRow, Named } from "../../../../src/panel/types.ts"

export function MoveDialog({ row, landings, onOpenChange }: { row: InboxRow; landings: Named[]; onOpenChange: (open: boolean) => void }) {
  const others = landings.filter((one) => one.id !== row.landing.id)
  const [landing, setLanding] = useState(others[0]?.id ?? "")
  const change = useChangeInbox()
  const target = others.find((one) => one.id === landing)
  const save = () => {
    if (!target || change.isPending) return
    change.mutate(
      { id: row.id, landing: target.id },
      {
        onSuccess: () => {
          toast.add({ type: "success", title: "Moved", description: `Mail to ${row.address} now lands in ${target.name}.` })
          onOpenChange(false)
        },
      },
    )
  }
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">Move {row.address}</DialogTitle>
          <DialogDescription>
            Its folder is made in the mailbox you pick, and new mail lands there. Mail already in {row.landing.address} stays where it is, and sends that wait for your answer are turned down.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {change.isError ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>Not moved</AlertTitle>
              <AlertDescription>{saidOf(change.error)}</AlertDescription>
            </Alert>
          ) : null}
          <Field>
            <FieldLabel>Lands in</FieldLabel>
            <Select items={others.map((one) => ({ value: one.id, label: one.name }))} value={landing} onValueChange={(next) => typeof next === "string" && setLanding(next)}>
              <SelectTrigger aria-label="New landing mailbox">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {others.map((one) => (
                    <SelectItem key={one.id} value={one.id}>
                      {one.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={!target || change.isPending} onClick={save}>
              {change.isPending ? <Spinner data-icon="inline-start" /> : null}
              Move inbox
            </Button>
          </DialogFooter>
        </FieldGroup>
      </DialogContent>
    </Dialog>
  )
}
