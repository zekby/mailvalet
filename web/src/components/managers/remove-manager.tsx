// Removing a manager: its key stops working at once; what it set up stays.
import { useState } from "react"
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useRemoveManager } from "@/lib/queries"
import type { ManagerRow } from "../../../../src/panel/types.ts"

export function RemoveManager({ row }: { row: ManagerRow }) {
  const [asking, setAsking] = useState(false)
  const remove = useRemoveManager()
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
        Remove
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {row.name}?</AlertDialogTitle>
            <AlertDialogDescription>Its key stops working at once. The agents it made and the access it set stay as they are.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(row.id, {
                  onSuccess: () => {
                    setAsking(false)
                    toast.add({ type: "success", title: `${row.name} removed` })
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
    </>
  )
}
