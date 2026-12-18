// DNS records a domain needs, each part copyable (a table on a wide screen, stacked on a phone), and links to set them at the DNS
// host in one go, asked only when the person wants them.
import { CheckIcon, CopyIcon, ExternalLinkIcon, SparklesIcon } from "lucide-react"
import { useEffect } from "react"
import { useCopy } from "@/components/bits"
import { Tool } from "@/components/domains/section"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useConnectLinks } from "@/lib/domain-queries"
import type { DnsRecord, DomainConnectLink } from "../../../../src/panel/types.ts"

const ROW = "grid grid-cols-1 gap-1.5 px-3 py-2.5 sm:grid-cols-[3.625rem_minmax(0,1fr)_minmax(0,1.35fr)] sm:gap-3"

function Copyable({ part, text, label }: { part: string; text: string; label: string }) {
  const [copied, copy] = useCopy()
  return (
    <div role="cell" className="min-w-0">
      <span className="mb-0.5 block text-[0.71875rem] text-muted-foreground sm:hidden">{part}</span>
      <span className="flex items-start gap-1">
        <code className="min-w-0 flex-1 rounded-[7px] bg-muted px-1.75 py-0.75 font-mono text-xs leading-relaxed break-all">{text}</code>
        <Button variant="ghost" size="icon-xs" onClick={() => copy(text)} aria-label={`Copy ${label}`} className={copied ? "text-success" : "text-muted-foreground"}>
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </span>
    </div>
  )
}

/** `label`: what the records are for, read out as the table's name. `empty`: said when there are none yet. */
export function Records({ records, label, empty }: { records: DnsRecord[]; label: string; empty?: string }) {
  if (records.length === 0) return <p className="text-[0.8125rem] text-muted-foreground">{empty ?? "No records yet."}</p>
  return (
    <div role="table" aria-label={label} className="divide-y overflow-hidden rounded-[0.875rem] border bg-card">
      <div role="row" className={`${ROW} bg-muted/65 py-1.75! text-xs font-medium text-muted-foreground max-sm:hidden`}>
        <span role="columnheader">Type</span>
        <span role="columnheader">Name</span>
        <span role="columnheader">Value</span>
      </div>
      {records.map((record) => (
        <div role="row" key={`${record.type} ${record.name} ${record.value}`} className={ROW}>
          <span role="cell" className="pt-0.75 font-mono text-xs leading-normal font-semibold">
            {record.type}
            {record.priority !== null ? <small className="ml-1.5 font-sans font-normal text-muted-foreground sm:ml-0 sm:block">priority {record.priority}</small> : null}
          </span>
          <Copyable part="Name" text={record.name} label={`${record.type} record name`} />
          <Copyable part="Value" text={record.value} label={`${record.type} record value`} />
        </div>
      ))}
    </div>
  )
}

function linkWords(link: DomainConnectLink, host: string): string {
  if (link.by === "domain_connect") return `Open the DNS settings at ${host}`
  return link.purpose === "tracking" ? `Add Resend's tracking records at ${host}` : `Add Resend's records at ${host}`
}

/** Each ask reads DNS and counts against the hour's checks. `scope`: a change that makes the links found before stale. */
export function ConnectTool({ id, scope }: { id: string; scope: string }) {
  const connect = useConnectLinks()
  const { reset } = connect
  useEffect(() => {
    reset()
  }, [id, scope, reset])
  const found = connect.data
  const host = found?.dnsHost ?? "your DNS host"
  const said = !found
    ? "If your DNS host supports it, add the records on this page in one go. Each look reads DNS and counts toward the hour's checks."
    : found.links.length === 0
      ? `${found.dnsHost ?? "Your DNS host"} has no one-click setup we can use. Add the records by hand.`
      : `${host} runs this domain's DNS. Each link opens it with the records filled in.`
  const action = !found ? (
    <Button size="sm" variant="outline" disabled={connect.isPending} onClick={() => connect.mutate(id)}>
      {connect.isPending ? <Spinner data-icon="inline-start" /> : <SparklesIcon data-icon="inline-start" />}
      Find one-click setup
    </Button>
  ) : (
    <div className="flex flex-wrap gap-2">
      {found.links.map((link) => (
        <Button key={link.url} size="sm" variant="outline" render={<a href={link.url} target="_blank" rel="noreferrer" />} nativeButton={false}>
          {linkWords(link, host)} <ExternalLinkIcon data-icon="inline-end" />
        </Button>
      ))}
    </div>
  )
  return (
    <Tool
      icon={SparklesIcon}
      title="One-click setup"
      said={
        <>
          {said}
          {connect.isError ? <span className="mt-1 block text-destructive">{saidOf(connect.error)}</span> : null}
        </>
      }
      action={action}
    />
  )
}
