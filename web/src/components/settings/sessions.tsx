// The browsers signed in to this account, told by when each signed in and was last seen: Mailvalet keeps no browser name or place.
// Signing one out, or every other one, takes a recent sign-in; this browser signs out from the menu.
import { MonitorIcon } from "lucide-react"
import { useState } from "react"
import { ListSkeleton, LoadError } from "@/components/bits"
import { SettingsMark, SettingsRow, SettingsRows, SettingsSection } from "@/components/settings/section"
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
import { ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useRevokeOthers, useRevokeSession, useSessions } from "@/lib/controls-queries"
import { relative, when } from "@/lib/time"
import type { SessionView } from "../../../../src/panel/types.ts"

export function SessionsSection() {
  const sessions = useSessions()
  return (
    <SettingsSection title="Browsers" description="Where your account is signed in now. Only times are kept: no browser name, address or place.">
      {sessions.isPending ? (
        <ListSkeleton rows={2} />
      ) : sessions.isError ? (
        <LoadError error={sessions.error} retry={() => sessions.refetch()} />
      ) : (
        <SettingsRows>
          {sessions.data.rows.map((row) => <SessionRow key={row.id} row={row} />)}
          {sessions.data.rows.length > 1 ? <OthersRow count={sessions.data.rows.length - 1} /> : null}
        </SettingsRows>
      )}
    </SettingsSection>
  )
}

function SessionRow({ row }: { row: SessionView }) {
  const [asking, setAsking] = useState(false)
  const revoke = useRevokeSession()
  return (
    <SettingsRow>
      <SettingsMark><MonitorIcon /></SettingsMark>
      <ItemContent>
        <ItemTitle>
          Browser
          {row.current ? <Badge variant="secondary">This browser</Badge> : null}
        </ItemTitle>
        <ItemDescription className="line-clamp-none">
          <span title={when(row.createdAt)}>Signed in {relative(row.createdAt)}</span> · <span title={when(row.updatedAt)}>last seen {relative(row.updatedAt)}</span>
        </ItemDescription>
      </ItemContent>
      {row.current ? null : (
        <ItemActions>
          <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
            Sign out
          </Button>
          <AlertDialog open={asking} onOpenChange={setAsking}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Sign out this browser?</AlertDialogTitle>
                <AlertDialogDescription>It signed in {relative(row.createdAt)}. It is signed out at once and needs a new sign-in to open the panel.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={revoke.isPending}
                  onClick={() =>
                    revoke.mutate(row.id, {
                      onSuccess: () => {
                        setAsking(false)
                        toast.add({ type: "success", title: "Browser signed out" })
                      },
                      onError: (error) => toast.add({ type: "error", title: "Not signed out", description: saidOf(error) }),
                    })
                  }
                >
                  {revoke.isPending ? <Spinner data-icon="inline-start" /> : null}
                  Sign out
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </ItemActions>
      )}
    </SettingsRow>
  )
}

function OthersRow({ count }: { count: number }) {
  const [asking, setAsking] = useState(false)
  const revoke = useRevokeOthers()
  return (
    <SettingsRow>
      <ItemContent>
        <ItemTitle>Sign out other browsers</ItemTitle>
        <ItemDescription className="line-clamp-none">Everywhere but here. Use it after signing in on a computer that is not yours.</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => setAsking(true)}>
          Sign out {count === 1 ? "1 browser" : `${count} browsers`}
        </Button>
      </ItemActions>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out every other browser?</AlertDialogTitle>
            <AlertDialogDescription>This browser stays signed in. The others need a new sign-in to open the panel. Agents keep working.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() =>
                revoke.mutate(undefined, {
                  onSuccess: () => {
                    setAsking(false)
                    toast.add({ type: "success", title: "Other browsers signed out" })
                  },
                  onError: (error) => toast.add({ type: "error", title: "Not signed out", description: saidOf(error) }),
                })
              }
            >
              {revoke.isPending ? <Spinner data-icon="inline-start" /> : null}
              Sign them out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsRow>
  )
}
