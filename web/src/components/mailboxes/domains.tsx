// The Domains tab: the person's own domains for agent inboxes, each proven in DNS (src/domains/), and the copy's shared ones.
import { GlobeIcon, InfoIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { ListSkeleton, LoadError } from "@/components/bits"
import { AddDomainDialog } from "@/components/mailboxes/domain-add"
import { DomainCard } from "@/components/mailboxes/domain-card"
import { SendingDialog } from "@/components/mailboxes/domain-sending"
import { SetupDialog } from "@/components/mailboxes/domain-setup"
import { TabIntro } from "@/components/mailboxes/state-pill"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useDomains } from "@/lib/domain-queries"
import { count, many } from "@/lib/numbers"
import type { Domains } from "../../../../src/panel/types.ts"

function SharedNotice({ shared, limits }: Pick<Domains, "shared" | "limits">) {
  return (
    <Alert>
      <InfoIcon />
      <AlertTitle className="wrap-anywhere">Shared {shared.length === 1 ? "domain" : "domains"}: {shared.join(", ")}</AlertTitle>
      <AlertDescription>
        You can make up to {many(limits.sharedInboxes, "agent inbox", "agent inboxes")} there without adding a domain. They only reply: each mail goes to
        the verified sender of the mail it answers, one recipient at a time, and all your shared inboxes together reach at most{" "}
        {many(limits.sharedRecipientsADay, "recipient")} a day.
      </AlertDescription>
    </Alert>
  )
}

export function DomainsTab() {
  const domains = useDomains()
  const [adding, setAdding] = useState(false)
  const [setupId, setSetupId] = useState<string | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  if (domains.isPending) return <ListSkeleton />
  if (domains.isError) return <LoadError error={domains.error} retry={() => domains.refetch()} />
  const { rows, shared, providers, carriers, provisioning, limits } = domains.data
  const full = rows.length >= limits.domains
  const sendingRow = rows.find((row) => row.id === sendingId)
  const add = (
    <Button onClick={() => setAdding(true)} disabled={!provisioning || full}>
      <PlusIcon data-icon="inline-start" /> Add domain
    </Button>
  )
  return (
    <div className="flex flex-col gap-4">
      <TabIntro text="Domains you own, for agent inboxes. A TXT record proves each one is yours, and you pick how its mail comes in and goes out." action={rows.length > 0 ? add : null} />
      {shared.length > 0 ? <SharedNotice shared={shared} limits={limits} /> : null}
      {rows.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GlobeIcon />
            </EmptyMedia>
            <EmptyTitle>{provisioning ? "Add your first domain" : "No new domains on this copy"}</EmptyTitle>
            <EmptyDescription>
              {provisioning
                ? "Use a subdomain such as agents.example.com, so your own mail stays where it is. You get the DNS records to add, and mail can come in free through your own Cloudflare or Resend."
                : "This copy of Mailvalet takes no new domains now."}
            </EmptyDescription>
          </EmptyHeader>
          {provisioning ? <EmptyContent>{add}</EmptyContent> : null}
        </Empty>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((row) => (
            <DomainCard key={row.id} row={row} onSetup={() => setSetupId(row.id)} onSending={() => setSendingId(row.id)} />
          ))}
        </ul>
      )}
      {full ? <p className="text-sm text-muted-foreground">You have added {count(limits.domains)} domains, the most one person can.</p> : null}
      {rows.length > 0 && !provisioning ? <p className="text-sm text-muted-foreground">This copy takes no new domains now. The ones you have keep working.</p> : null}
      {adding ? <AddDomainDialog onOpenChange={setAdding} onAdded={(id) => { setAdding(false); setSetupId(id) }} /> : null}
      {setupId ? <SetupDialog id={setupId} providers={providers} onSwitch={setSetupId} onOpenChange={(open) => !open && setSetupId(null)} /> : null}
      {sendingRow ? <SendingDialog row={sendingRow} carriers={carriers} onOpenChange={(open) => !open && setSendingId(null)} /> : null}
    </div>
  )
}
