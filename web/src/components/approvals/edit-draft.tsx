// Changing a waiting send's subject and text before saying yes. Who it is from and to and its files are shown and kept as they are:
// the Worker writes the draft again and refuses an edit made from an older view of it (src/asks/edit.ts).
import { PaperclipIcon, PencilIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useEditDraft } from "@/lib/controls-queries"
import { SUBJECT_MAX, TEXT_MAX } from "../../../../src/asks/limits.ts"
import type { AskView, DraftView } from "../../../../src/panel/types.ts"

function Kept({ mail }: { mail: DraftView }) {
  const lines: [string, string][] = [
    ["From", mail.from],
    ["To", mail.to.join(", ") || "(No direct recipients)"],
    ...(mail.cc.length > 0 ? [["Cc", mail.cc.join(", ")] as [string, string]] : []),
    ...(mail.bcc.length > 0 ? [["Bcc", mail.bcc.join(", ")] as [string, string]] : []),
  ]
  return (
    <dl className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
      {lines.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="wrap-anywhere">{value}</dd>
        </div>
      ))}
      {mail.files.length > 0 && (
        <div className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">Files</dt>
          <dd className="space-y-1">
            {mail.files.map((file, index) => (
              <p key={index} className="flex items-baseline gap-1.5 wrap-anywhere">
                <PaperclipIcon aria-hidden="true" className="size-3.5 shrink-0 self-center text-muted-foreground" />
                {file}
              </p>
            ))}
          </dd>
        </div>
      )}
    </dl>
  )
}

/** The draft as the dialog opened on it: the edit names this revision, so one saved elsewhere since is refused as stale. */
type Opened = { revision: number; subject: string; text: string }

export function EditDraft({ ask, disabled }: { ask: AskView; disabled: boolean }) {
  const [opened, setOpened] = useState<Opened | null>(null)
  const [subject, setSubject] = useState("")
  const [text, setText] = useState("")
  const edit = useEditDraft()
  const mail = ask.mail
  if (!mail) return null
  const change = (next: boolean) => {
    setOpened(next ? { revision: ask.revision, subject: mail.subject, text: mail.text } : null)
    if (!next) return
    setSubject(mail.subject)
    setText(mail.text)
    edit.reset()
  }
  const same = opened !== null && subject.trim() === opened.subject && text === opened.text
  return (
    <>
      <Button size="lg" variant="outline" onClick={() => change(true)} disabled={disabled || mail.cut} title={mail.cut ? "Too long to change here. Change it in your mail app." : undefined}>
        <PencilIcon /> Edit
      </Button>
      <Dialog open={opened !== null} onOpenChange={change}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit the draft</DialogTitle>
            <DialogDescription>Change the subject and text before you send it. Who it goes to and its files stay as they are.</DialogDescription>
          </DialogHeader>
          <Kept mail={mail} />
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (!opened) return
              edit.mutate(
                { id: ask.id, revision: opened.revision, subject: subject.trim(), text },
                {
                  onSuccess: () => {
                    setOpened(null)
                    toast.add({ type: "success", title: "Draft saved", description: "Read it once more, then approve or decline." })
                  },
                },
              )
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="draft-subject">Subject</FieldLabel>
                <Input id="draft-subject" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={SUBJECT_MAX} required autoComplete="off" />
              </Field>
              <Field data-invalid={edit.isError || undefined}>
                <FieldLabel htmlFor="draft-text">Text</FieldLabel>
                <Textarea id="draft-text" value={text} onChange={(event) => setText(event.target.value)} maxLength={TEXT_MAX} className="min-h-60 leading-relaxed" />
                {edit.isError ? <FieldError>{saidOf(edit.error)}</FieldError> : null}
              </Field>
              <DialogFooter>
                <Button type="submit" disabled={same || !subject.trim() || edit.isPending}>
                  {edit.isPending ? <Spinner data-icon="inline-start" /> : null}
                  Save draft
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
