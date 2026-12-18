// Bringing a domain's mail in through the person's own Cloudflare (deploy/cloudflare-email-relay/): the door and its secret, the
// Worker, and Email Routing, as three steps. The secret is shown only in the answer that made it; a new one is asked for inline.
import { CheckIcon, CloudIcon, ExternalLinkIcon, KeyRoundIcon, LockIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { CopyField } from "@/components/bits"
import { StepNumber } from "@/components/domains/marks"
import { PANEL } from "@/components/domains/provider-panels"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { DomainView } from "../../../../src/panel/types.ts"

const DEPLOY_RELAY = "https://deploy.workers.cloudflare.com/?url=https://github.com/zekby/mailvalet/tree/main/deploy/cloudflare-email-relay"

function RelayStep({ n, done, now, title, children }: { n: number; done: boolean; now: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:top-8.5 [&:not(:last-child)]:before:-bottom-4 [&:not(:last-child)]:before:left-3.5 [&:not(:last-child)]:before:border-l [&:not(:last-child)]:before:border-dashed [&:not(:last-child)]:before:border-muted-foreground/45">
      <StepNumber n={n} done={done} now={now} />
      <div className="flex min-w-0 flex-col items-start gap-2 pt-0.5">
        <p className={done || now ? "text-sm font-semibold" : "text-sm font-semibold text-muted-foreground"}>{title}</p>
        {children}
      </div>
    </li>
  )
}

type RelayProps = { view: DomainView; secret: string | null; pending: boolean; make: () => void; copied: () => void }

function SecretPart({ secret, pending, make, copied }: Omit<RelayProps, "view">) {
  const [renewing, setRenewing] = useState(false)
  if (secret) {
    return (
      <div role="status" className="flex w-full flex-col gap-2.5 rounded-xl border border-warning/45 bg-warning/8 p-3">
        <p className="flex flex-wrap items-center gap-1.5 text-[0.78125rem] font-semibold text-warning">
          <TriangleAlertIcon className="size-3.5" /> Relay secret <code className="font-mono">RELAY_SECRET</code>, shown only now
        </p>
        <CopyField value={secret} label="relay secret" secret />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-[1_1_14rem] text-[0.8125rem] text-muted-foreground">Copy it into the Worker before you leave this page. It is kept sealed and never shown again.</p>
          <Button size="xs" variant="outline" onClick={copied}>
            <CheckIcon data-icon="inline-start" /> I copied it
          </Button>
        </div>
      </div>
    )
  }
  if (renewing) {
    return (
      <div className="flex w-full flex-col items-start gap-2 rounded-[0.875rem] border border-warning/40 bg-warning/7 p-3.5">
        <p className="text-sm font-semibold">Make a new relay secret?</p>
        <p className="text-[0.8125rem] text-muted-foreground">The old secret stops working at once. Mail waits at the sending server, which tries again, until the Worker has the new one.</p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={pending}
            onClick={() => {
              setRenewing(false)
              make()
            }}
          >
            Make a new secret
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setRenewing(false)}>
            Keep the old one
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 flex-[1_1_14rem] text-[0.8125rem] text-muted-foreground">
        <LockIcon className="mr-1.5 inline size-3.5 align-[-2px]" />
        The secret was shown once, when it was made. Lost it? Make a new one.
      </p>
      <Button size="xs" variant="outline" onClick={() => setRenewing(true)} disabled={pending}>
        <KeyRoundIcon data-icon="inline-start" /> New secret
      </Button>
    </div>
  )
}

export function RelayPanel({ view, secret, pending, make, copied }: RelayProps) {
  const inUse = view.provider === "relay"
  const ready = inUse && view.receiving === "ready"
  return (
    <ol className={`${PANEL} gap-5!`}>
      <RelayStep n={1} done={inUse && !secret} now={!inUse || secret !== null} title="Make the door and its secret">
        {inUse ? (
          <>
            {view.endpoint ? (
              <div className="flex w-full flex-col gap-1.5">
                <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  Door address <code className="rounded-[5px] bg-muted px-1.5 font-mono text-[0.6875rem] text-foreground">MAILVALET_INBOUND</code>
                </p>
                <CopyField value={view.endpoint} label="door address" />
              </div>
            ) : null}
            <SecretPart secret={secret} pending={pending} make={make} copied={copied} />
          </>
        ) : (
          <>
            <p className="text-[0.8125rem] text-muted-foreground">The relay Worker posts this domain's mail to its own door at Mailvalet, signed with a secret only the two of them know.</p>
            <Button size="sm" disabled={pending} onClick={make}>
              {pending ? <Spinner data-icon="inline-start" /> : <KeyRoundIcon data-icon="inline-start" />} Make door and secret
            </Button>
          </>
        )}
      </RelayStep>
      <RelayStep n={2} done={ready} now={inUse && !ready} title="Deploy the relay Worker">
        <p className="text-[0.8125rem] text-muted-foreground">On the Cloudflare account that has {view.name}. Paste the door address and the secret when it asks.</p>
        {inUse ? (
          <Button size="sm" render={<a href={DEPLOY_RELAY} target="_blank" rel="noreferrer" />} nativeButton={false}>
            <CloudIcon data-icon="inline-start" /> Deploy to Cloudflare <ExternalLinkIcon data-icon="inline-end" />
          </Button>
        ) : null}
      </RelayStep>
      <RelayStep n={3} done={ready} now={inUse && !ready} title="Turn on Email Routing">
        <p className="text-[0.8125rem] text-muted-foreground">
          In Cloudflare, open Email Routing for {view.name}, turn it on, and send the catch-all address to the relay Worker. It adds the MX records below for you.
        </p>
      </RelayStep>
    </ol>
  )
}
