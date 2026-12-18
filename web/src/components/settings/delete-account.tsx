// Deleting the account: the person types their address before everything Mailvalet holds for them goes.
import { useState } from "react"
import { SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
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
import { Input } from "@/components/ui/input"
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useDeleteAccount } from "@/lib/queries"

export function DeleteAccount({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState("")
  const remove = useDeleteAccount()
  const sure = typed.trim().toLowerCase() === email.toLowerCase()
  return (
    <SettingsSection title="Delete account" description="Removes your mailbox connections, agents, keys, grants and activity. Your mail stays on your mail server.">
      <SettingsRows danger>
        <SettingsRow>
          <ItemContent>
            <ItemTitle>Delete this account</ItemTitle>
            <ItemDescription>Every agent loses access at once. This cannot be undone.</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button size="sm" variant="destructive" onClick={() => setOpen(true)}>
              Delete account
            </Button>
          </ItemActions>
        </SettingsRow>
      </SettingsRows>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setTyped("")
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>Every agent loses access at once. This cannot be undone. Type your email address to go on.</AlertDialogDescription>
          </AlertDialogHeader>
          <Input aria-label="Your email address" placeholder={email} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my account</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!sure || remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => window.location.assign("/"),
                  onError: (error) => toast.add({ type: "error", title: "Not deleted", description: saidOf(error) }),
                })
              }
            >
              {remove.isPending ? <Spinner data-icon="inline-start" /> : null}
              Delete everything
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  )
}
