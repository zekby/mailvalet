// How an own domain's mail comes in (src/domains/README.md, Providers): the choices this copy offers, and what each needs. A relay's
// secret is shown only in the answer that made it.
import { CheckIcon, ExternalLinkIcon, KeyRoundIcon } from "lucide-react"
import { useState } from "react"
import { CopyField } from "@/components/bits"
import { Badge } from "@/components/ui/badge"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useSetProvider } from "@/lib/domain-queries"
import { PROVIDER } from "@/lib/domain-words"
import type { DomainProvider, DomainProviderBody, DomainView } from "../../../../src/panel/types.ts"

/** The free ways first. */
const ORDER: readonly DomainProvider[] = ["relay", "resend", "cloudflare", "mta"]
const DEPLOY_RELAY = "https://deploy.workers.cloudflare.com/?url=https://github.com/zekby/mailvalet/tree/main/deploy/cloudflare-email-relay"

export function ProviderPicker({ view, providers }: { view: DomainView; providers: DomainProvider[] }) {
  const [picked, setPicked] = useState<DomainProvider>(view.provider)
  const set = useSetProvider()
  const apply = (body: DomainProviderBody) =>
    set.mutate(
      { id: view.id, body },
      {
        onSuccess: () => toast.add({ type: "success", title: `Mail comes in through ${PROVIDER[body.provider].label}`, description: "Add the records below, then check." }),
        onError: (error) => toast.add({ type: "error", title: "Not changed", description: saidOf(error) }),
      },
    )
  const shown = ORDER.filter((one) => providers.includes(one) || one === view.provider)
  return (
    <div className="flex flex-col gap-3">
      <RadioGroup value={picked} onValueChange={(next) => setPicked(next as DomainProvider)} className="grid gap-2 sm:grid-cols-2">
        {shown.map((one) => (
          <FieldLabel key={one} htmlFor={`provider-${one}`}>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldTitle>
                  {PROVIDER[one].label}
                  {one === view.provider ? <Badge variant="secondary">In use</Badge> : null}
                </FieldTitle>
                <FieldDescription>{PROVIDER[one].says}</FieldDescription>
              </FieldContent>
              <RadioGroupItem value={one} id={`provider-${one}`} />
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
      {picked === "relay" ? (
        <RelayPanel view={view} secret={set.data?.secret ?? null} pending={set.isPending} make={() => apply({ provider: "relay" })} />
      ) : picked === "resend" ? (
        <ResendForm current={view.provider === "resend"} pending={set.isPending} connect={(key) => apply({ provider: "resend", key })} />
      ) : picked !== view.provider ? (
        <Button className="self-start" size="sm" disabled={set.isPending} onClick={() => apply({ provider: picked })}>
          {set.isPending ? <Spinner data-icon="inline-start" /> : null}
          Use {PROVIDER[picked].label}
        </Button>
      ) : null}
    </div>
  )
}

function RelayPanel({ view, secret, pending, make }: { view: DomainView; secret: string | null; pending: boolean; make: () => void }) {
  const [renewing, setRenewing] = useState(false)
  if (view.provider !== "relay") {
    return (
      <Button className="self-start" size="sm" disabled={pending} onClick={make}>
        {pending ? <Spinner data-icon="inline-start" /> : null}
        Use your Cloudflare
      </Button>
    )
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-muted/40 p-3.5">
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-[0.8125rem]">
        <li>Deploy the relay Worker on the Cloudflare account that has the domain.</li>
        <li>Give it the door address as MAILVALET_INBOUND and the secret as RELAY_SECRET.</li>
        <li>Turn on Email Routing for the domain and send its catch-all address to the Worker.</li>
      </ol>
      <Button className="self-start" size="sm" render={<a href={DEPLOY_RELAY} target="_blank" rel="noreferrer" />} nativeButton={false}>
        Deploy to Cloudflare <ExternalLinkIcon data-icon="inline-end" />
      </Button>
      {view.endpoint ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium text-muted-foreground">Door address (MAILVALET_INBOUND)</p>
          <CopyField value={view.endpoint} label="door address" />
        </div>
      ) : null}
      {secret ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium text-warning">Relay secret (RELAY_SECRET): shown only now. Copy it into the Worker before you close this.</p>
          <CopyField value={secret} label="relay secret" secret />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[0.8125rem] text-muted-foreground">The secret was shown once, when you chose this. Lost it? Make a new one.</p>
          <Button size="sm" variant="outline" onClick={() => setRenewing(true)} disabled={pending}>
            <KeyRoundIcon data-icon="inline-start" /> New secret
          </Button>
        </div>
      )}
      <AlertDialog open={renewing} onOpenChange={setRenewing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Make a new relay secret?</AlertDialogTitle>
            <AlertDialogDescription>
              The old secret stops working at once. Mail waits at the sending server, which tries again, until the Worker has the new one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep the old one</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setRenewing(false)
                make()
              }}
            >
              Make a new secret
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function ResendForm({ current, pending, connect }: { current: boolean; pending: boolean; connect: (key: string) => void }) {
  const [key, setKey] = useState("")
  const typed = key.trim()
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (typed) connect(typed)
      }}
    >
      <Field>
        <FieldLabel htmlFor="resend-key">Resend API key</FieldLabel>
        <Input id="resend-key" type="password" autoComplete="off" spellCheck={false} placeholder="re_..." className="font-mono" value={key} onChange={(event) => setKey(event.target.value)} />
        <FieldDescription>
          {current ? "Connected. Give a new key to change it." : "A key with full access, so Mailvalet can add the domain and its webhook in your account."} Mailvalet keeps it sealed and never shows it again.
        </FieldDescription>
      </Field>
      <Button type="submit" size="sm" className="self-start" disabled={pending || !typed.startsWith("re_")}>
        {pending ? <Spinner data-icon="inline-start" /> : current ? <CheckIcon data-icon="inline-start" /> : null}
        {current ? "Save new key" : "Connect Resend"}
      </Button>
    </form>
  )
}
