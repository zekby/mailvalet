// The person's own SMTP login for a domain's sending: host, port, user name and password. Tried once before it is kept, and only
// ever sent to the host typed.
import { LockIcon } from "lucide-react"
import { cn } from "cn"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export type Smtp = { host: string; port: "465" | "587"; user: string; password: string }

export const NO_SMTP: Smtp = { host: "", port: "465", user: "", password: "" }

const PORTS = [
  { value: "465", label: "465 · SSL/TLS" },
  { value: "587", label: "587 · STARTTLS" },
] as const

/** `saved`: a login is kept already, so an empty password field says so. */
export function SmtpFields({ smtp, onChange, saved, domain }: { smtp: Smtp; onChange: (next: Smtp) => void; saved: boolean; domain: string }) {
  return (
    <>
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
            placeholder={saved ? "Saved and sealed" : undefined}
            value={smtp.password}
            onChange={(event) => onChange({ ...smtp, password: event.target.value })}
          />
        </Field>
      </div>
      <FieldDescription>
        <LockIcon className="mr-1.5 inline size-3.5 align-[-2px]" />
        Mailvalet signs in once to try it and sends nothing. It is kept sealed and goes only to this server. Your mail host may ask for its own SPF and
        DKIM records for {domain}.
      </FieldDescription>
    </>
  )
}
