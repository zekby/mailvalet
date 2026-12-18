// Domains: the person's own domains for agent inboxes, each proven in DNS (src/domains/), as cards with their three states, and the
// copy's shared ones. Adding one is its own page (domain-new.tsx); setting one up is the domain's page (domain.tsx).
import { PlusIcon } from "lucide-react"
import { Link } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { DomainCard } from "@/components/domains/domain-card"
import { FirstDomain } from "@/components/domains/first-domain"
import { SharedNotice } from "@/components/domains/shared-notice"
import { PageHeader } from "@/components/shell"
import { Button } from "@/components/ui/button"
import { useDomains } from "@/lib/domain-queries"
import { count } from "@/lib/numbers"

export function DomainsView() {
  const domains = useDomains()
  if (domains.isPending) return <ListSkeleton />
  if (domains.isError) return <LoadError error={domains.error} retry={() => domains.refetch()} />
  const { rows, shared, provisioning, limits } = domains.data
  const notice = shared.length > 0 ? <SharedNotice shared={shared} limits={limits} first={rows.length === 0} /> : null
  if (rows.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <FirstDomain provisioning={provisioning} max={limits.domains} />
        {notice}
      </div>
    )
  }
  const full = rows.length >= limits.domains
  const waiting = rows.filter((row) => row.ownership !== "verified").length
  const add = (
    <Button render={<Link to="/panel/domains/new" />} nativeButton={false}>
      <PlusIcon data-icon="inline-start" /> Add domain
    </Button>
  )
  return (
    <>
      <PageHeader
        title="Domains"
        description="Domains you own, for agent inboxes. A TXT record proves each one is yours, and you choose how its mail comes in and goes out."
        actions={provisioning && !full ? add : null}
      />
      <div className="flex flex-col gap-4">
        {notice}
        <ul className="grid gap-3.5 lg:grid-cols-2">
          {rows.map((row) => (
            <DomainCard key={row.id} row={row} />
          ))}
        </ul>
        <p className="text-[0.8125rem] text-muted-foreground">
          {count(rows.length)} of {count(limits.domains)} domains
          {waiting > 0 ? ` · ${count(waiting)} ${waiting === 1 ? "needs" : "need"} you` : ""} · Verified domains are checked again every day.
          {full ? " You have added the most one person can." : ""}
          {provisioning ? "" : " This copy takes no new domains now. The ones you have keep working."}
        </p>
      </div>
    </>
  )
}
