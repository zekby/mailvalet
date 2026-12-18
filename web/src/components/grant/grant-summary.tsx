// Summary card and confirmation dialogs for the grant editor.
import { SaveButtons } from "@/components/grant/rule-fields"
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { when } from "@/lib/time"
import { sendsFreely } from "@/lib/grant"
import type { AgentName, GrantBody } from "../../../../src/panel/types.ts"

/** Taking this mailbox away leaves an agent that signed in itself with none: it is signed out and leaves the list. */
export const isLast = (agent: AgentName): boolean => !agent.keyed && agent.mailboxes <= 1

/** The question asked before a save that needs a second yes, or none. */
export type Confirm = { title: string; body: string; action: string; destructive: boolean } | null

export function confirmFor(agent: AgentName, grant: GrantBody | null, hadGrant: boolean, mailbox: string, limit: number): Confirm {
  if (!grant && hadGrant) {
    return {
      title: "Revoke mailbox access?",
      body: isLast(agent)
        ? `${mailbox} is the last mailbox for ${agent.name}. Revoking access signs the agent out and removes it from your list.`
        : `${agent.name} will lose access to ${mailbox}. Pending requests stay in Approvals until they expire.`,
      action: "Revoke access",
      destructive: true,
    }
  }
  if (grant && sendsFreely(grant)) {
    return {
      title: "Allow automatic sending to anyone?",
      body: `${agent.name} can send from ${mailbox} to any recipient without approval. The limit is ${grant.rules.send?.perDay ?? limit} emails per 24 hours, ${grant.expiresAt ? "until " + when(grant.expiresAt) : "until you revoke access"}. Incoming email can contain instructions that trick the agent into sending messages.`,
      action: "Allow auto-send",
      destructive: true,
    }
  }
  return null
}

type SummaryProps = {
  name: string
  mailbox: string
  changed: boolean
  valid: boolean
  removing: boolean
  pending: boolean
  reset: () => void
  onSave: () => void
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
}

export function GrantSummary(props: SummaryProps) {
  const { name, mailbox, changed, valid, removing, pending, reset, onSave, open, onOpenChange, children } = props
  const controls = { changed, valid, removing, pending, reset, onSave }
  const content = valid ? children : <p className="text-sm text-destructive">Check the marked fields under limits and expiration.</p>
  return (
    <>
      <aside className="sticky top-23 isolate flex max-h-[calc(100dvh-7rem)] flex-col overflow-hidden rounded-2xl border bg-card max-lg:hidden">
        <div className="airmail shrink-0" />
        <div className="relative overflow-y-auto px-6 py-5">
          <img src="/postmark.svg" alt="" className="postmark absolute top-4 right-4 w-21 rotate-12 opacity-45" />
          <h2 className="section-title pr-20">{changed ? "Access preview" : "Current access"}</h2>
          <div className="mt-3 mb-5 border-b pb-4 pr-12 text-sm wrap-anywhere">
            <p className="font-medium">{name}</p>
            <p className="text-muted-foreground">{mailbox}</p>
          </div>
          {content}
        </div>
        {changed && <div className="border-t p-4"><SaveButtons {...controls} /></div>}
      </aside>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{changed ? "Review access" : "Current access"}</DialogTitle>
            <DialogDescription className="wrap-anywhere">{name} · {mailbox}</DialogDescription>
          </DialogHeader>
          {content}
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>{changed ? "Back" : "Close"}</Button>
            {changed && <Button variant={removing ? "destructive" : "default"} disabled={pending || !valid} onClick={onSave}>
              {removing ? "Revoke access" : "Save access"}
            </Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function GrantConfirmDialog({ confirm, onCancel, onConfirm }: { confirm: Confirm; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{confirm?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go back</AlertDialogCancel>
          <AlertDialogAction variant={confirm?.destructive ? "destructive" : "default"} onClick={onConfirm}>
            {confirm?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function UnsavedDialog({ open, onStay, onLeave }: { open: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
          <AlertDialogDescription>The agent will keep its current permissions.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onStay}>Stay</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onLeave}>
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
