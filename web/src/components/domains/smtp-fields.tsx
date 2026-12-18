// The person's own SMTP login for a domain's sending: host, port, user name and password, or Cloudflare Email Sending filled in.
// Tried once before it is kept, and only ever sent to the host typed.
import { CloudIcon, ExternalLinkIcon, LockIcon } from "lucide-react"
import { cn } from "cn"
import { ToneAlert } from "@/components/domains/marks"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { tokensPage } from "../../../../src/domains/cloudflare-token.ts"

export type Smtp = { host: string; port: "465" | "587"; user: string; password: string }

export const NO_SMTP: Smtp = { host: "", port: "465", user: "", password: "" }

const PORTS = [
  { value: "465", label: "465 · SSL/TLS" },
  { value: "587", label: "587 · STARTTLS" },
] as const

/** Cloudflare's SMTP submission: implicit TLS on 465 only, the literal user `api_token`, an API token as the password. */
const CLOUDFLARE_SMTP = { host: "smtp.mx.cloudflare.net", port: "465", user: "api_token" } as const satisfies Omit<Smtp, "password">
const CLOUDFLARE_SMTP_GUIDE = "https://developers.cloudflare.com/email-service/api/send-emails/smtp/"
const CLOUDFLARE_ONBOARD = "Email Service > Email Sending"

const isCloudflare = (smtp: Smtp): boolean => smtp.host.trim().toLowerCase() === CLOUDFLARE_SMTP.host

/** What Cloudflare Email Sending asks for, and the plan limit that turns recipients away. */
function CloudflareNote({ domain }: { domain: string }) {
  return (
    <ToneAlert
      tone="idle"
      icon={CloudIcon}
      title="Cloudflare Email Sending"
      action={
        <>
          <Button size="sm" variant="outline" render={<a href={tokensPage(null)} target="_blank" rel="noreferrer" />} nativeButton={false}>
            Create a token <ExternalLinkIcon data-icon="inline-end" />
          </Button>
          <Button size="sm" variant="outline" render={<a href={CLOUDFLARE_SMTP_GUIDE} target="_blank" rel="noreferrer" />} nativeButton={false}>
            Cloudflare's SMTP guide <ExternalLinkIcon data-icon="inline-end" />
          </Button>
        </>
      }
    >
      <p>
        Add {domain} under {CLOUDFLARE_ONBOARD} in Cloudflare first. For the password, create an API token with the Email Sending: Edit permission.
      </p>
      <p>
        <strong className="font-semibold">On Workers Free it sends only to the verified destination addresses of your account</strong>, the test mail too, and
        refuses any other recipient. Workers Paid sends to anyone. A refused recipient fails that one mail; the domain keeps sending.
      </p>
    </ToneAlert>
  )
}

/** `saved`: a login is kept already, so an empty password field says so. */
export function SmtpFields({ smtp, onChange, saved, domain }: { smtp: Smtp; onChange: (next: Smtp) => void; saved: boolean; domain: string }) {
  const cloudflare = isCloudflare(smtp)
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[0.8125rem] text-muted-foreground">Fill in for</span>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...smtp, ...CLOUDFLARE_SMTP })}>
          <CloudIcon data-icon="inline-start" /> Cloudflare Email Sending
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="smtp-host">SMTP server</FieldLabel>
          <Input id="smtp-host" autoComplete="off" spellCheck={false} placeholder="smtp.example.com" value={smtp.host} onChange={(event) => onChange({ ...smtp, host: event.target.value })} />
        </Field>
        <Field>
          <FieldLabel id="smtp-port">Port</FieldLabel>
          <div role="radiogroup" aria-labelledby="smtp-port" className="flex gap-0.5 rounded-[0.625rem] bg-muted p-0.75">
            {PORTS.map((port) => (
              <button
                key={port.value}
                type="button"
                role="radio"
                aria-checked={smtp.port === port.value}
                onClick={() => onChange({ ...smtp, port: port.value })}
                className={cn(
                  "h-7.5 flex-1 rounded-lg px-2 text-[0.78125rem] font-medium whitespace-nowrap text-muted-foreground",
                  smtp.port === port.value && "bg-card text-foreground ring-1 ring-border"
                )}
              >
                {port.label}
              </button>
            ))}
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor="smtp-user">User name</FieldLabel>
          <Input id="smtp-user" autoComplete="off" spellCheck={false} value={smtp.user} onChange={(event) => onChange({ ...smtp, user: event.target.value })} />
        </Field>
        <Field>
          <FieldLabel htmlFor="smtp-password">Password</FieldLabel>
          <Input
            id="smtp-password"
            type="password"
            autoComplete="new-password"
            placeholder={saved ? "Saved and sealed" : cloudflare ? "Cloudflare API token" : undefined}
            value={smtp.password}
            onChange={(event) => onChange({ ...smtp, password: event.target.value })}
          />
        </Field>
      </div>
      {cloudflare ? <CloudflareNote domain={domain} /> : null}
      <FieldDescription>
        <LockIcon className="mr-1.5 inline size-3.5 align-[-2px]" />
        Mailvalet signs in once to try it and sends nothing. It is kept sealed and goes only to this server. Your mail host may ask for its own SPF and
        DKIM records for {domain}.
      </FieldDescription>
    </>
  )
}
