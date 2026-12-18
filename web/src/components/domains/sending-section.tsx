// Step 3 of a domain's page: how its inboxes send (src/domains/README.md, Carriers). The person's SMTP server, their Resend key,
// the same Cloudflare account for a domain whose mail comes through it, or nothing; the records a carrier asks for; a test mail.
import type { LucideIcon } from "lucide-react"
import { BuildingIcon, InfoIcon, KeyRoundIcon, PencilIcon, SendIcon, ServerIcon } from "lucide-react"
import { useState } from "react"
import { Records } from "@/components/domains/dns-records"
import { ToneAlert } from "@/components/domains/marks"
import { OptionCard } from "@/components/domains/option-card"
import { Section } from "@/components/domains/section"
import { NO_SMTP, type Smtp, SmtpFields } from "@/components/domains/smtp-fields"
import { TestMail } from "@/components/domains/test-mail"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useDropSending, useSetSending } from "@/lib/domain-queries"
import { CARRIER, type Choice, DRAFT_ONLY, draftOnly, sendingState } from "@/lib/domain-words"
import type { CarrierKind, DomainSendingBody, DomainView } from "../../../../src/panel/types.ts"

/** A carrier, or none of the person's own: read and draft only. */
type Way = CarrierKind | "none"

const ICON: Record<Way, LucideIcon> = { smtp: ServerIcon, resend: KeyRoundIcon, cloudflare: BuildingIcon, none: PencilIcon }
const choiceOf = (way: Way): Choice => (way === "none" ? DRAFT_ONLY : CARRIER[way])

/** The ways this domain can send: the same Cloudflare account only for a domain whose mail comes through it, which needs no "none". */
function waysOf(view: DomainView, carriers: CarrierKind[]): Way[] {
  const own = carriers.filter((one) => one !== "cloudflare")
  return view.provider === "cloudflare" ? [...own, "cloudflare"] : [...own, "none"]
}

/** What saving sends for a carrier; null while what it needs is missing, and for "none", which is a DELETE. */
function bodyOf(way: Way, smtp: Smtp, key: string, keyless: boolean): DomainSendingBody | null {
  if (way === "cloudflare") return { kind: "cloudflare" }
  if (way === "resend") return key ? { kind: "resend", key } : keyless ? { kind: "resend" } : null
  if (way !== "smtp" || !smtp.host.trim() || !smtp.user.trim() || !smtp.password) return null
  return { kind: "smtp", host: smtp.host.trim(), port: smtp.port === "465" ? 465 : 587, user: smtp.user.trim(), password: smtp.password }
}

type Said = { tone: "ok" | "idle"; title: string; said?: string }

type Props = { view: DomainView; carriers: CarrierKind[]; email: string | undefined }

export function SendingSection({ view, carriers, email }: Props) {
  const current: Way = draftOnly(view) ? "none" : view.carrier
  const ways = waysOf(view, carriers)
  const [picked, setPicked] = useState<Way>(current)
  const way = ways.includes(picked) ? picked : current
  const [smtp, setSmtp] = useState<Smtp>(NO_SMTP)
  const [key, setKey] = useState("")
  const set = useSetSending()
  const drop = useDropSending()
  const keyless = view.provider === "resend"
  const body = bodyOf(way, smtp, key.trim(), keyless)
  const same = way === current
  const pending = set.isPending || drop.isPending
  const [said, setSaid] = useState<Said | null>(null)
  const failed = set.error ?? drop.error
  const pick = (next: Way) => {
    setPicked(next)
    setSaid(null)
    set.reset()
    drop.reset()
  }
  const save = () => {
    if (way === "none") {
      drop.mutate(view.id, { onSuccess: () => setSaid({ tone: "ok", title: `${view.name} reads and drafts only` }) })
      return
    }
    if (!body) return
    set.mutate(
      { id: view.id, body },
      {
        onSuccess: ({ ready }) => {
          setSmtp(NO_SMTP)
          setKey("")
          setSaid(ready ? { tone: "ok", title: `${view.name} can send now` } : { tone: "idle", title: "Saved", said: "Sending starts once the domain is verified and its sending records are in place." })
        },
      }
    )
  }
  const savable = !(same && (way === "none" || way === "cloudflare"))
  const sendingRecords = view.records.filter((record) => record.purpose === "sending")
  return (
    <Section id="out" n={3} title="Choose how it sends" said={sendingState(view)} desc="How its agent inboxes send mail. Without a way to send, agents read and write drafts only.">
      <RadioGroup aria-label="How mail goes out" value={way} onValueChange={(next) => pick(next as Way)} className="gap-2">
        {ways.map((one) => (
          <OptionCard key={one} compact group="carrier" value={one} icon={ICON[one]} title={choiceOf(one).label} says={choiceOf(one).says} inUse={one === current} />
        ))}
      </RadioGroup>
      {view.provider !== "cloudflare" && carriers.includes("cloudflare") ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          <InfoIcon className="mr-1.5 inline size-3.5 align-[-2px]" />
          Sending through the same Cloudflare account works only for a domain whose mail comes in through it.
        </p>
      ) : null}
      {savable ? (
        <form
          className="flex flex-col gap-3.5 rounded-2xl border bg-muted/40 p-4"
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
        >
          {way === "smtp" ? <SmtpFields smtp={smtp} onChange={setSmtp} saved={view.carrier === "smtp"} domain={view.name} /> : null}
          {way === "resend" ? (
            <Field>
              <FieldLabel htmlFor="sending-key">Resend API key{keyless ? " (optional)" : ""}</FieldLabel>
              <Input id="sending-key" type="password" autoComplete="off" spellCheck={false} placeholder="re_..." className="font-mono" value={key} onChange={(event) => setKey(event.target.value)} />
              <FieldDescription>
                {keyless ? "Leave it empty to use the key this domain's mail already comes in with." : "A key with full access, so Mailvalet can turn on sending for the domain in your account."}
              </FieldDescription>
            </Field>
          ) : null}
          {way === "none" ? <p className="text-[0.8125rem] text-muted-foreground">Agents keep reading and writing drafts. Saving removes the saved login or key.</p> : null}
          {way === "cloudflare" ? <p className="text-[0.8125rem] text-muted-foreground">Sends through the Cloudflare account that runs this Mailvalet. Ready together with receiving.</p> : null}
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="submit" size="sm" disabled={pending || (way !== "none" && !body)}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {way === "smtp" ? "Try and save" : "Save"}
            </Button>
            {same ? <span className="text-[0.8125rem] text-muted-foreground">The saved {way === "smtp" ? "login" : "key"} stays until you save a new one.</span> : null}
          </div>
        </form>
      ) : null}
      {failed ? (
        <ToneAlert tone="bad" title="Not saved">
          {saidOf(failed)}
        </ToneAlert>
      ) : said ? (
        <ToneAlert tone={said.tone} title={said.title}>
          {said.said}
        </ToneAlert>
      ) : null}
      {sendingRecords.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <p className="flex items-center gap-1.5 text-[0.78125rem] font-semibold text-muted-foreground">
              <SendIcon className="size-3.5" /> Records for sending
            </p>
            <span className="text-[0.8125rem] text-muted-foreground">Resend asks for these DKIM and SPF records.</span>
          </div>
          <Records records={sendingRecords} label="Sending records" />
        </div>
      ) : null}
      <TestMail view={view} email={email} />
    </Section>
  )
}
