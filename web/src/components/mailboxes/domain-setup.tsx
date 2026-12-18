// Setting up an own domain: how its mail comes in, the DNS records to add, and a check of them now. A domain whose mail already
// goes elsewhere is warned about first, with its subdomain one click away.
import { ArrowRightIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react"
import { ListSkeleton, LoadError } from "@/components/bits"
import { ProviderPicker } from "@/components/mailboxes/domain-provider"
import { ConnectLinks, DnsRecords } from "@/components/mailboxes/domain-records"
import { StatePill, Step } from "@/components/mailboxes/state-pill"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useAddDomain, useDomain, useRemoveDomain, useVerifyDomain } from "@/lib/domain-queries"
import { checkLine, OUTCOME, OWNERSHIP, RECEIVING } from "@/lib/domain-words"
import { relative, when } from "@/lib/time"
import type { DomainProvider, DomainView } from "../../../../src/panel/types.ts"

type Props = { id: string; providers: DomainProvider[]; onSwitch: (id: string) => void; onOpenChange: (open: boolean) => void }

export function SetupDialog({ id, providers, onSwitch, onOpenChange }: Props) {
  const domain = useDomain(id)
  const providerKey = domain.data
    ? `${domain.data.id}:${domain.data.provider}:${domain.data.checks.find((one) => one.kind === "provider")?.at ?? 0}:${domain.data.checks.filter((one) => one.kind === "provider").length}`
    : ""
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{domain.data ? `Set up ${domain.data.name}` : "Set up a domain"}</DialogTitle>
          <DialogDescription>Pick how its mail comes in, add the records at your DNS host, then check them.</DialogDescription>
        </DialogHeader>
        {domain.isPending ? (
          <ListSkeleton rows={2} />
        ) : domain.isError ? (
          <LoadError error={domain.error} retry={() => domain.refetch()} />
        ) : (
          <div className="flex flex-col gap-6">
            {domain.data.apexConflict ? <ConflictAlert view={domain.data} onSwitch={onSwitch} /> : null}
            <Step n={1} title="How its mail comes in">
              <ProviderPicker key={domain.data.id} view={domain.data} providers={providers} />
            </Step>
            <Step n={2} title="DNS records">
              <DnsRecords records={domain.data.records} />
              <ConnectLinks key={providerKey} id={domain.data.id} scope={providerKey} />
            </Step>
            <Step n={3} title="Check">
              <CheckPanel key={domain.data.id} view={domain.data} />
            </Step>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The domain's MX already names other hosts: pointing them here would take all of its mail. */
function ConflictAlert({ view, onSwitch }: { view: DomainView; onSwitch: (id: string) => void }) {
  const add = useAddDomain()
  const remove = useRemoveDomain()
  const hosts = view.apexConflict?.hosts ?? []
  const suggest = view.apexConflict?.suggest ?? null
  // Only a domain just added, holding nothing yet, is swapped for its subdomain in one click.
  const swappable = suggest !== null && view.ownership === "pending" && view.inboxes === 0
  const swap = (name: string) =>
    add.mutate(
      { name },
      {
        onSuccess: (added) => {
          onSwitch(added.id)
          remove.mutate(view.id)
        },
        onError: (error) => toast.add({ type: "error", title: `${name} was not added`, description: saidOf(error) }),
      },
    )
  return (
    <Alert className="border-warning/40 bg-warning/10">
      <TriangleAlertIcon className="text-warning" />
      <AlertTitle>Mail for {view.name} already goes elsewhere</AlertTitle>
      <AlertDescription>
        Its MX records name {hosts.join(", ")}. Pointing them here would move all of that mail to agent inboxes.
        {suggest ? ` A subdomain such as ${suggest} keeps it where it is.` : " Use a subdomain instead, so it stays where it is."}
      </AlertDescription>
      {suggest && swappable ? (
        <AlertAction>
          <Button size="sm" variant="secondary" disabled={add.isPending} onClick={() => swap(suggest)}>
            {add.isPending ? <Spinner data-icon="inline-start" /> : null}
            Use {suggest}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  )
}

function CheckPanel({ view }: { view: DomainView }) {
  const verify = useVerifyDomain()
  const found = verify.data ? OUTCOME[verify.data.outcome] : null
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatePill label="Ownership" tone={OWNERSHIP[view.ownership].tone} value={OWNERSHIP[view.ownership].label} />
        <StatePill label="Receiving" tone={RECEIVING[view.receiving].tone} value={RECEIVING[view.receiving].label} />
        <Button size="sm" className="sm:ml-auto" onClick={() => verify.mutate(view.id)} disabled={verify.isPending}>
          {verify.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
          Verify DNS
        </Button>
      </div>
      {view.claimEndsAt ? (
        <p className="text-[0.8125rem] text-muted-foreground">Add the TXT record by {when(view.claimEndsAt)}. A check after that gives the domain a new value to add.</p>
      ) : null}
      {verify.isError ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Not checked</AlertTitle>
          <AlertDescription>{saidOf(verify.error)}</AlertDescription>
        </Alert>
      ) : found ? (
        <Alert className={found.tone === "ok" ? "border-success/35 bg-success/10" : found.tone === "wait" ? "border-warning/40 bg-warning/10" : "border-destructive/35 bg-destructive/10"}>
          <AlertTitle>{found.title}</AlertTitle>
          <AlertDescription>{found.said}</AlertDescription>
        </Alert>
      ) : null}
      {view.checks.length > 0 ? (
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Recent</p>
          <ol className="flex flex-col gap-1 text-[0.8125rem]">
            {view.checks.map((check, index) => (
              <li key={`${check.at}-${index}`} className="flex justify-between gap-3">
                <span>{checkLine(check)}</span>
                <span className="shrink-0 text-muted-foreground">{relative(check.at)}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  )
}
