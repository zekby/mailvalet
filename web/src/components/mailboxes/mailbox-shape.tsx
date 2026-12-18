// A mailbox's folders and the addresses it sends as, read from its mail server when the dialog opens: what grant rules choose from.
import { FolderIcon, MailIcon } from "lucide-react"
import { LoadError } from "@/components/bits"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { useShape } from "@/lib/queries"

/** Names a folder role gets beside the folder's own name. */
const ROLE_WORDS: Record<string, string> = { inbox: "Inbox", drafts: "Drafts", sent: "Sent", trash: "Trash", junk: "Junk", archive: "Archive" }

export function MailboxShape({ id, address, open, close }: { id: string; address: string; open: boolean; close: () => void }) {
  const shape = useShape(id, open)
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : close())}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{address}</DialogTitle>
          <DialogDescription>Its folders and the addresses it sends as, read from its mail server just now.</DialogDescription>
        </DialogHeader>
        {shape.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-5 w-56" />
          </div>
        ) : shape.isError ? (
          <LoadError error={shape.error} retry={() => shape.refetch()} />
        ) : (
          <div className="flex flex-col gap-5 text-sm">
            <section>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Addresses ({shape.data.addresses.length})</h3>
              <ul className="space-y-1.5">
                {shape.data.addresses.map((one) => (
                  <li key={one} className="flex items-center gap-2 wrap-anywhere">
                    <MailIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    {one}
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Folders ({shape.data.folders.length})</h3>
              <ul className="space-y-1.5">
                {shape.data.folders.map((folder) => (
                  <li key={folder.id} className="flex items-center gap-2 wrap-anywhere">
                    <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    {folder.name}
                    {folder.role && ROLE_WORDS[folder.role] && ROLE_WORDS[folder.role] !== folder.name ? <span className="text-muted-foreground">({ROLE_WORDS[folder.role]})</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
