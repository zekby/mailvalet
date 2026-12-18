// The Agent inboxes tab: addresses of their own for agents, on the person's proven domains or the copy's shared ones (src/gate/).
// With none yet, it says what is missing first: a domain, or a mailbox for the mail to land in.
import { GlobeIcon, InboxIcon, type LucideIcon, MailPlusIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { ConnectDialog } from "@/components/mailboxes/connect-dialog"
import { InboxCard } from "@/components/mailboxes/inbox-card"
import { NewInboxDialog } from "@/components/mailboxes/inbox-dialog"
import { TabIntro } from "@/components/mailboxes/state-pill"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useDomains, useInboxes } from "@/lib/domain-queries"
import { count } from "@/lib/numbers"

type Missing = { icon: LucideIcon; title: string; said: string; action: React.ReactNode }

export function InboxesTab() {
  const inboxes = useInboxes()
  const domains = useDomains()
  const [adding, setAdding] = useState(false)
  const [connecting, setConnecting] = useState(false)
  if (inboxes.isPending) return <ListSkeleton />
  if (inboxes.isError) return <LoadError error={inboxes.error} retry={() => inboxes.refetch()} />
  const { rows, domains: names, landings, max, sends } = inboxes.data
  const shared = domains.data?.shared ?? []
  const hasOwn = (domains.data?.rows.length ?? 0) > 0
  const full = rows.length >= max
  const add = (
    <Button onClick={() => setAdding(true)} disabled={names.length === 0 || full}>
      <PlusIcon data-icon="inline-start" /> Add agent inbox
    </Button>
  )
  const missing: Missing =
    names.length === 0
      ? {
          icon: GlobeIcon,
          title: hasOwn ? "Verify your domain first" : "Add a domain first",
          said: hasOwn
            ? "An agent inbox can be made once its domain's TXT record checks out. Open Domains to check it."
            : "An agent inbox lives on a domain you own. Add one and prove it with a TXT record; a subdomain such as agents.example.com works well.",
          action: (
            <Button render={<Link to={hasOwn ? "/panel/domains" : "/panel/domains/new"} />} nativeButton={false}>
              <GlobeIcon data-icon="inline-start" /> {hasOwn ? "Open Domains" : "Add a domain"}
            </Button>
          ),
        }
      : landings.length === 0
        ? {
            icon: MailPlusIcon,
            title: "Connect a mailbox for the mail to land in",
            said: "An agent inbox writes its mail into a folder of a mailbox you connect. A mailbox you keep for agents is best.",
            action: (
              <Button onClick={() => setConnecting(true)}>
                <MailPlusIcon data-icon="inline-start" /> Connect a mailbox
              </Button>
            ),
          }
        : { icon: InboxIcon, title: "No agent inboxes yet", said: `Give an agent an address of its own, such as billing-bot@${names[0]}.`, action: add }
  return (
    <div className="flex flex-col gap-4">
      <TabIntro
        text={`Addresses of their own for agents. Only mail for the address is shown, nothing else of the mailbox it lands in.${sends ? "" : " On this copy they read and draft; they do not send."}`}
        action={rows.length > 0 ? add : null}
      />
      {rows.length > 0 ? (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((row) => (
            <InboxCard key={row.id} row={row} landings={landings} />
          ))}
        </ul>
      ) : (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <missing.icon />
            </EmptyMedia>
            <EmptyTitle>{missing.title}</EmptyTitle>
            <EmptyDescription>{missing.said}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{missing.action}</EmptyContent>
        </Empty>
      )}
      {full ? <p className="text-sm text-muted-foreground">You have {count(max)} agent inboxes, the most one person can.</p> : null}
      {adding ? (
        <NewInboxDialog inboxes={inboxes.data} shared={shared} sharedMax={domains.data?.limits.sharedInboxes ?? 0} onConnect={() => setConnecting(true)} onOpenChange={setAdding} />
      ) : null}
      {connecting ? <ConnectDialog open mailboxId={null} address="" auth={null} onOpenChange={(open) => !open && setConnecting(false)} /> : null}
    </div>
  )
}
