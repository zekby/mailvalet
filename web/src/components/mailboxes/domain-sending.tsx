// How an own domain's inboxes send (src/domains/README.md, Carriers): the person's SMTP server, their Resend key, this copy's
// Cloudflare for a domain whose mail comes through it, or nothing. A login or key is tried before it is kept, and never shown again.
import { SendIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { StatePill } from "@/components/mailboxes/state-pill"
import { Menu } from "@/components/list-bits"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useDropSending, useSetSending, useTestSending } from "@/lib/domain-queries"
import { CARRIER, carrierLabel, type Choice, DRAFT_ONLY, draftOnly, sendingState } from "@/lib/domain-words"
import { usePanelState } from "@/lib/queries"
import type { CarrierKind, DomainRow, DomainSendingBody } from "../../../../src/panel/types.ts"

/** A carrier, or none of the person's own: read and draft only. */
type Way = CarrierKind | "none"
type Smtp = { host: string; port: "465" | "587"; user: string; password: string }

const PORTS = [
  { value: "465", label: "465 (SSL/TLS)" },
  { value: "587", label: "587 (STARTTLS)" },
] as const

const choiceOf = (way: Way): Choice => (way === "none" ? DRAFT_ONLY : CARRIER[way])

/** The ways this domain can send: the copy's Cloudflare only for a domain whose mail comes through it, which needs no "none". */
function waysOf(row: DomainRow, carriers: CarrierKind[]): Way[] {
  const own = carriers.filter((one) => one !== "cloudflare")
  return row.provider === "cloudflare" ? [...own, "cloudflare"] : [...own, "none"]
}

/** What saving sends for a carrier; null while what it needs is missing, and for "none", which is a DELETE. */
function bodyOf(way: Way, smtp: Smtp, key: string, keyless: boolean): DomainSendingBody | null {
  if (way === "cloudflare") return { kind: "cloudflare" }
  if (way === "resend") return key ? { kind: "resend", key } : keyless ? { kind: "resend" } : null
  if (way !== "smtp" || !smtp.host.trim() || !smtp.user.trim() || !smtp.password) return null
  return { kind: "smtp", host: smtp.host.trim(), port: smtp.port === "465" ? 465 : 587, user: smtp.user.trim(), password: smtp.password }
}

function SmtpFields({ smtp, onChange }: { smtp: Smtp; onChange: (next: Smtp) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <Field>
        <FieldLabel htmlFor="smtp-host">SMTP server</FieldLabel>
        <Input id="smtp-host" autoComplete="off" spellCheck={false} placeholder="smtp.example.com" value={smtp.host} onChange={(event) => onChange({ ...smtp, host: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel>Port</FieldLabel>
        <Menu label="Port" picks={PORTS} value={smtp.port} onChange={(port) => onChange({ ...smtp, port })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="smtp-user">User name</FieldLabel>
        <Input id="smtp-user" autoComplete="off" spellCheck={false} value={smtp.user} onChange={(event) => onChange({ ...smtp, user: event.target.value })} />
      </Field>
      <Field className="sm:col-span-2">
        <FieldLabel htmlFor="smtp-password">Password</FieldLabel>
        <Input id="smtp-password" type="password" autoComplete="new-password" value={smtp.password} onChange={(event) => onChange({ ...smtp, password: event.target.value })} />
        <FieldDescription>Mailvalet signs in once to try it and sends nothing. It is kept sealed and goes only to this server.</FieldDescription>
      </Field>
    </div>
  )
}

export function SendingDialog({ row, carriers, onOpenChange }: { row: DomainRow; carriers: CarrierKind[]; onOpenChange: (open: boolean) => void }) {
  const ways = waysOf(row, carriers)
  const [way, setWay] = useState<Way>(draftOnly(row) ? "none" : row.carrier)
  const [smtp, setSmtp] = useState<Smtp>({ host: "", port: "465", user: "", password: "" })
  const [key, setKey] = useState("")
  const set = useSetSending()
  const drop = useDropSending()
  const test = useTestSending()
  const email = usePanelState().data?.me.email
  const state = sendingState(row)
  const failed = set.error ?? drop.error
  const keyless = row.provider === "resend"
  const body = bodyOf(way, smtp, key.trim(), keyless)
  const save = () => {
    if (way === "none") {
      drop.mutate(row.id, { onSuccess: () => toast.add({ type: "success", title: `${row.name} reads and drafts only` }) })
      return
    }
    if (!body) return
    set.mutate(
      { id: row.id, body },
      { onSuccess: ({ ready }) => toast.add(ready ? { type: "success", title: `${row.name} can send now` } : { type: "info", title: "Saved", description: "Sending starts once the domain is verified and its sending records are in place." }) },
    )
  }
  const sendTest = () =>
    test.mutate(row.id, {
      onSuccess: () => toast.add({ type: "success", title: "Test mail sent", description: email ? `Look for it at ${email}.` : undefined }),
      onError: (error) => toast.add({ type: "error", title: "Test mail did not go out", description: saidOf(error) }),
    })
  const pending = set.isPending || drop.isPending
  const testable = row.ownership === "verified" && row.sending !== "suspended" && !draftOnly(row)
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">Sending for {row.name}</DialogTitle>
          <DialogDescription>How its agent inboxes send mail. Without a way to send, agents read and write drafts only.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          <FieldGroup>
            <div className="flex flex-wrap items-center gap-2">
              <StatePill label="Sending" tone={state.tone} value={state.label} />
              {draftOnly(row) ? null : <Badge variant="outline">Out: {carrierLabel(row)}</Badge>}
            </div>
            {failed ? (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>Not saved</AlertTitle>
                <AlertDescription>{saidOf(failed)}</AlertDescription>
              </Alert>
            ) : null}
            <RadioGroup value={way} onValueChange={(next) => setWay(next as Way)} className="gap-2">
              {ways.map((one) => (
                <FieldLabel key={one} htmlFor={`carrier-${one}`}>
                  <Field orientation="horizontal">
                    <FieldContent>
                      <FieldTitle>{choiceOf(one).label}</FieldTitle>
                      <FieldDescription>{choiceOf(one).says}</FieldDescription>
                    </FieldContent>
                    <RadioGroupItem value={one} id={`carrier-${one}`} />
                  </Field>
                </FieldLabel>
              ))}
            </RadioGroup>
            {way === "smtp" ? <SmtpFields smtp={smtp} onChange={setSmtp} /> : null}
            {way === "resend" ? (
              <Field>
                <FieldLabel htmlFor="sending-key">Resend API key{keyless ? " (optional)" : ""}</FieldLabel>
                <Input id="sending-key" type="password" autoComplete="off" spellCheck={false} placeholder="re_..." className="font-mono" value={key} onChange={(event) => setKey(event.target.value)} />
                <FieldDescription>{keyless ? "Leave it empty to use the key this domain's mail already comes in with." : "A key with full access, so Mailvalet can turn on sending for the domain in your account."}</FieldDescription>
              </Field>
            ) : null}
            {(way === "smtp" || way === "resend") && way === row.carrier ? <p className="text-[0.8125rem] text-muted-foreground">The saved login or key stays until you save a new one.</p> : null}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 p-3">
              <p className="min-w-0 text-[0.8125rem] text-muted-foreground wrap-anywhere">
                {testable ? `Sends one mail through the saved way to ${email ?? "your own address"}.` : "Verify the domain and save how it sends, then try it."}
              </p>
              <Button type="button" size="sm" variant="outline" disabled={!testable || test.isPending} onClick={sendTest}>
                {test.isPending ? <Spinner data-icon="inline-start" /> : <SendIcon data-icon="inline-start" />}
                Send test email
              </Button>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button type="submit" disabled={pending || (way !== "none" && !body)}>
                {pending ? <Spinner data-icon="inline-start" /> : null}
                Save
              </Button>
            </DialogFooter>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  )
}
