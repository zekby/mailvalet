// What the panel shows when a view breaks.
import { TriangleAlertIcon } from "lucide-react"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

/** A view that threw, or a view's code that did not load (often after a new version went live): offer a fresh load. */
export function RouteError() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-4">
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>This part of the panel did not load</AlertTitle>
        <AlertDescription>Load the page again. If it keeps happening, sign out and back in.</AlertDescription>
        <AlertAction>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            Load again
          </Button>
        </AlertAction>
      </Alert>
    </div>
  )
}
