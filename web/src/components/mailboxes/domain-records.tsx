// The DNS records an own domain needs, by what each is for, each part copyable; and links to set them at the DNS host in one go.
import { CheckIcon, CopyIcon, ExternalLinkIcon, WandSparklesIcon } from "lucide-react"
import { useEffect } from "react"
import { useCopy } from "@/components/bits"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useConnectLinks } from "@/lib/domain-queries"
import { PURPOSE } from "@/lib/domain-words"
import type { DnsRecord, DomainConnectLink } from "../../../../src/panel/types.ts"

const PURPOSES: readonly DnsRecord["purpose"][] = ["ownership", "receiving", "sending"]

function Copyable({ text, label }: { text: string; label: string }) {
  const [copied, copy] = useCopy()
  return (
    <div className="flex items-start gap-1">
      <code className="min-w-0 flex-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs break-all">{text}</code>
      <Button variant="ghost" size="icon-xs" onClick={() => copy(text)} aria-label={`Copy ${label}`}>
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </div>
  )
}

export function DnsRecords({ records }: { records: DnsRecord[] }) {
  if (records.length === 0) return <p className="text-[0.8125rem] text-muted-foreground">No records yet. Pick how its mail comes in first.</p>
  return (
    <div className="overflow-hidden rounded-xl border">
      <table className="w-full table-fixed text-left text-[0.8125rem]">
        <colgroup>
          <col className="w-16" />
          <col />
          <col />
        </colgroup>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Type</th>
            <th scope="col" className="px-3 py-2 font-medium">Name</th>
            <th scope="col" className="px-3 py-2 font-medium">Value</th>
          </tr>
        </thead>
        {PURPOSES.map((purpose) => {
          const group = records.filter((one) => one.purpose === purpose)
          if (group.length === 0) return null
          return (
            <tbody key={purpose} className="border-t">
              <tr>
                <th scope="rowgroup" colSpan={3} className="px-3 pt-2.5 pb-1 text-xs font-semibold">
                  {PURPOSE[purpose].label} <span className="font-normal text-muted-foreground">· {PURPOSE[purpose].says}</span>
                </th>
              </tr>
              {group.map((record) => (
                <tr key={`${record.type} ${record.name} ${record.value}`} className="align-top">
                  <td className="px-3 py-1.5 font-mono text-xs font-medium">
                    {record.type}
                    {record.priority !== null ? <span className="block font-normal text-muted-foreground">priority {record.priority}</span> : null}
                  </td>
                  <td className="px-3 py-1.5">
                    <Copyable text={record.name} label={`${record.type} record name`} />
                  </td>
                  <td className="px-3 py-1.5">
                    <Copyable text={record.value} label={`${record.type} record value`} />
                  </td>
                </tr>
              ))}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}

function linkWords(link: DomainConnectLink, host: string): string {
  if (link.by === "domain_connect") return `Open the DNS settings at ${host}`
  return link.purpose === "tracking" ? `Add Resend's tracking records at ${host}` : `Add Resend's records at ${host}`
}

/** Asked only when the person wants it: each ask reads DNS and counts against the hour's checks. */
export function ConnectLinks({ id, scope }: { id: string; scope?: string }) {
  const connect = useConnectLinks()
  const { reset } = connect
  useEffect(() => {
    reset()
  }, [id, scope, reset])
  if (!connect.data) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={connect.isPending} onClick={() => connect.mutate(id)}>
          {connect.isPending ? <Spinner data-icon="inline-start" /> : <WandSparklesIcon data-icon="inline-start" />}
          Find one-click setup
        </Button>
        {connect.isError ? <p className="text-[0.8125rem] text-destructive">{saidOf(connect.error)}</p> : null}
      </div>
    )
  }
  const named = connect.data.dnsHost
  if (connect.data.links.length === 0) {
    return <p className="text-[0.8125rem] text-muted-foreground">{named ?? "Your DNS host"} has no one-click setup we can use. Add the records by hand.</p>
  }
  return (
    <div className="flex flex-wrap gap-2">
      {connect.data.links.map((link) => (
        <Button key={link.url} size="sm" variant="outline" render={<a href={link.url} target="_blank" rel="noreferrer" />} nativeButton={false}>
          {linkWords(link, named ?? "your DNS host")} <ExternalLinkIcon data-icon="inline-end" />
        </Button>
      ))}
    </div>
  )
}
