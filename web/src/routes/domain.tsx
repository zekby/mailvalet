// One domain's page: everything it needs, in the order it is needed. Its proof in DNS, how its mail comes in, how it goes out,
// and beside them its agent inboxes and removing it. Each confirmation is asked inline, on the page.
import { ArrowLeftIcon } from "lucide-react"
import { Link, useParams } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { DomainHead } from "@/components/domains/domain-head"
import { DomainSide } from "@/components/domains/domain-side"
import { OwnershipSection } from "@/components/domains/ownership-section"
import { ReceivingSection } from "@/components/domains/receiving-section"
import { SendingSection } from "@/components/domains/sending-section"
import { useDomain, useDomains } from "@/lib/domain-queries"
import { usePanelState } from "@/lib/queries"

export function DomainView() {
  const id = useParams().domainId ?? ""
  const domain = useDomain(id)
  const domains = useDomains()
  const email = usePanelState().data?.me.email
  const back = (
    <Link to="/panel/domains" className="text-link self-start text-sm">
      <ArrowLeftIcon className="size-4" /> Domains
    </Link>
  )
  if (domain.isPending || domains.isPending) {
    return (
      <div className="flex flex-col gap-4.5">
        {back}
        <ListSkeleton />
      </div>
    )
  }
  if (domain.isError || domains.isError) {
    const failed = domain.isError ? domain : domains
    return (
      <div className="flex flex-col gap-4.5">
        {back}
        <LoadError error={failed.error} retry={() => failed.refetch()} />
      </div>
    )
  }
  const view = domain.data
  return (
    <div key={view.id} className="flex flex-col gap-4.5">
      {back}
      <DomainHead view={view} />
      <div className="grid items-start gap-4.5 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4.5">
          <OwnershipSection view={view} />
          <ReceivingSection view={view} providers={domains.data.providers} />
          <SendingSection view={view} carriers={domains.data.carriers} email={email} />
        </div>
        <DomainSide view={view} />
      </div>
    </div>
  )
}
