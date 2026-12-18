// The servers and username a person can name when Mailvalet does not find them from the address.
import { ChevronDownIcon, ServerIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export type Servers = { server: string; imap: string; smtp: string; username: string }
export const NO_SERVERS: Servers = { server: "", imap: "", smtp: "", username: "" }

type Props = { hidden?: boolean; open: boolean; onOpenChange: (open: boolean) => void; value: Servers; onChange: (value: Servers) => void }

export function ServerFields({ hidden, open, onOpenChange, value, onChange }: Props) {
  const set = (field: keyof Servers) => (event: { target: { value: string } }) => onChange({ ...value, [field]: event.target.value })
  const jmap = value.server.trim() !== ""
  return (
    <Collapsible hidden={hidden} open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger render={<Button type="button" variant="ghost" size="sm" className="-ml-2" />}>
        <ServerIcon data-icon="inline-start" />
        Advanced settings
        <ChevronDownIcon data-icon="inline-end" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FieldGroup className="pt-3">
          <Field>
            <FieldLabel htmlFor="connect-server">JMAP server</FieldLabel>
            <Input id="connect-server" type="url" inputMode="url" placeholder="https://mail.example.com" value={value.server} onChange={set("server")} maxLength={300} />
            <FieldDescription>Leave the servers empty and Mailvalet finds them from your address.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="connect-imap">IMAP server</FieldLabel>
            <Input id="connect-imap" inputMode="url" placeholder="imap.example.com" value={value.imap} onChange={set("imap")} maxLength={260} disabled={jmap} />
            <FieldDescription>For a mailbox without JMAP. Mail is read on port 993.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="connect-smtp">SMTP server</FieldLabel>
            <Input id="connect-smtp" inputMode="url" placeholder="smtp.example.com" value={value.smtp} onChange={set("smtp")} maxLength={260} disabled={jmap} />
            <FieldDescription>Tries port 465, then 587 with STARTTLS. Add a port to use only that one.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="connect-username">Username</FieldLabel>
            <Input id="connect-username" autoComplete="username" placeholder="The email address" value={value.username} onChange={set("username")} maxLength={254} />
          </Field>
        </FieldGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}
