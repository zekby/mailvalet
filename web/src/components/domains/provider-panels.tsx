// What the other ways of bringing a domain's mail in need, under the choice on its page (src/domains/README.md, Providers): the
// person's Resend key, or nothing more for the same Cloudflare account or this copy's mail server. The relay is relay-panel.tsx.
import { useState } from "react"
import { StatePill } from "@/components/mailboxes/state-pill"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { PROVIDER } from "@/lib/domain-words"
import type { ChosenProvider } from "../../../../src/panel/types.ts"

export const PANEL = "flex flex-col gap-3.5 rounded-2xl border bg-muted/40 p-4"

type ResendProps = { inUse: boolean; pending: boolean; connect: (key: string) => void }

export function ResendPanel({ inUse, pending, connect }: ResendProps) {
  const [key, setKey] = useState("")
  const typed = key.trim()
  return (
    <form
      className={PANEL}
      onSubmit={(event) => {
        event.preventDefault()
        if (typed) connect(typed)
      }}
    >
      {inUse ? (
        <p className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
          <StatePill tone="ok" value="Connected" /> Mail comes in through your Resend account, handed over with a signed webhook.
        </p>
      ) : null}
      <Field>
        <FieldLabel htmlFor="resend-key">Resend API key</FieldLabel>
        <Input id="resend-key" type="password" autoComplete="off" spellCheck={false} placeholder="re_..." className="font-mono" value={key} onChange={(event) => setKey(event.target.value)} />
        <FieldDescription>
          {inUse ? "Give a new key to change it." : "A key with full access, so Mailvalet can add the domain and its webhook in your Resend account."} It is kept sealed and never shown again.
        </FieldDescription>
      </Field>
      <Button type="submit" size="sm" className="self-start" disabled={pending || !typed.startsWith("re_")}>
        {pending ? <Spinner data-icon="inline-start" /> : null}
        {inUse ? "Save new key" : "Connect Resend"}
      </Button>
    </form>
  )
}

const SIMPLE_SAYS: Partial<Record<ChosenProvider, string>> = {
  cloudflare: "Works only when the domain's DNS is on the same Cloudflare account that runs this Mailvalet. Nothing to deploy.",
  mta: "This Mailvalet's mail server takes the mail and hands it over with MTA Hooks. Nothing to deploy.",
}

export function SimplePanel({ provider, inUse, pending, use }: { provider: ChosenProvider; inUse: boolean; pending: boolean; use: () => void }) {
  return (
    <div className={`${PANEL} flex-row! flex-wrap items-center justify-between`}>
      <p className="min-w-0 flex-[1_1_16rem] text-[0.8125rem] text-muted-foreground">{SIMPLE_SAYS[provider]}</p>
      {inUse ? (
        <StatePill tone="ok" value="In use" />
      ) : (
        <Button size="sm" disabled={pending} onClick={use}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Use {PROVIDER[provider].label}
        </Button>
      )}
    </div>
  )
}
