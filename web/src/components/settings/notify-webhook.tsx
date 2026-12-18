// The person's signed webhook: added or replaced with a new secret shown once, tested, and removed. Setting an address takes a
// recent sign-in. Posts are signed with Standard Webhooks and hold the kind, the time and ids only.
import { WebhookIcon } from "lucide-react"
import { useState } from "react"
import { CopyField } from "@/components/bits"
import { SettingsMark, SettingsRow } from "@/components/settings/section"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useDropWebhook, useSetNotifications, useTestWebhook } from "@/lib/controls-queries"
import { relative } from "@/lib/time"
import type { Notifications } from "../../../../src/panel/types.ts"

/** Statuses below this count as the webhook taking the post. */
const TAKEN_BELOW = 300

export function WebhookRow({ view }: { view: Notifications }) {
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const test = useTestWebhook()
  const drop = useDropWebhook()
  const hook = view.webhook
  const tryIt = () =>
    test.mutate(undefined, {
      onSuccess: ({ status }) => toast.add(status < TAKEN_BELOW ? { type: "success", title: `Your webhook answered ${status}` } : { type: "error", title: `Your webhook answered ${status}`, description: "Check its address and that it accepts the post." }),
      onError: (error) => toast.add({ type: "error", title: "Not sent", description: saidOf(error) }),
    })
  return (
    <SettingsRow>
      <SettingsMark><WebhookIcon /></SettingsMark>
      <ItemContent>
        <ItemTitle>
          Webhook
          {hook ? <Badge variant="secondary">On</Badge> : null}
        </ItemTitle>
        <ItemDescription className="line-clamp-none wrap-anywhere">
          {hook ? `Posts to ${hook.host}, set ${relative(hook.since)}.` : "Post signed notices to your own https address."} Each post holds ids only.
        </ItemDescription>
      </ItemContent>
      <ItemActions className="flex-wrap">
        {hook ? (
          <>
            <Button size="sm" variant="outline" disabled={test.isPending} onClick={tryIt}>
              {test.isPending ? <Spinner data-icon="inline-start" /> : null}
              Send a test
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Replace</Button>
            <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRemoving(true)}>Remove</Button>
          </>
        ) : (
          <Button size="sm" onClick={() => setEditing(true)}>Add webhook</Button>
        )}
      </ItemActions>
      <WebhookDialog open={editing} close={() => setEditing(false)} replacing={hook !== null} />
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the webhook?</AlertDialogTitle>
            <AlertDialogDescription>Nothing more is posted to {hook?.host}. Its secret is forgotten.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={drop.isPending}
              onClick={() =>
                drop.mutate(undefined, {
                  onSuccess: () => {
                    setRemoving(false)
                    toast.add({ type: "success", title: "Webhook removed" })
                  },
                  onError: (error) => toast.add({ type: "error", title: "Not removed", description: saidOf(error) }),
                })
              }
            >
              {drop.isPending ? <Spinner data-icon="inline-start" /> : null}
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsRow>
  )
}

function WebhookDialog({ open, close, replacing }: { open: boolean; close: () => void; replacing: boolean }) {
  const [url, setUrl] = useState("")
  const [secret, setSecret] = useState<string | null>(null)
  const set = useSetNotifications()
  const change = (next: boolean) => {
    if (next) return
    close()
    setUrl("")
    setSecret(null)
    set.reset()
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        {secret ? (
          <>
            <DialogHeader>
              <DialogTitle>Webhook set</DialogTitle>
              <DialogDescription>Copy the signing secret now: it is shown only this once. Check each post's signature with it, as Standard Webhooks describes.</DialogDescription>
            </DialogHeader>
            <CopyField value={secret} label="signing secret" secret />
            <DialogFooter>
              <Button onClick={() => change(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{replacing ? "Replace the webhook" : "Add a webhook"}</DialogTitle>
              <DialogDescription>An https address on a public host name. It gets a new signing secret{replacing ? ", and the old address and secret stop at once" : ""}.</DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                set.mutate({ webhook: url.trim() }, { onSuccess: (done) => setSecret(done.secret) })
              }}
            >
              <FieldGroup>
                <Field data-invalid={set.isError || undefined}>
                  <FieldLabel htmlFor="notify-hook">Address</FieldLabel>
                  <Input id="notify-hook" type="url" inputMode="url" placeholder="https://hooks.example.com/mailvalet" value={url} onChange={(event) => setUrl(event.target.value)} required autoComplete="off" />
                  {set.isError ? <FieldError>{saidOf(set.error)}</FieldError> : null}
                </Field>
                <DialogFooter>
                  <Button type="submit" disabled={!url.trim() || set.isPending}>
                    {set.isPending ? <Spinner data-icon="inline-start" /> : null}
                    Save
                  </Button>
                </DialogFooter>
              </FieldGroup>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
