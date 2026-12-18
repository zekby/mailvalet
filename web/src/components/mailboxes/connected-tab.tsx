// The Connected tab: the mailboxes the person connected, a page at a time; connect one, connect one again, remove one. The Worker
// searches, narrows and orders the list (src/panel/queries/mailboxes.ts).
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { ListSkeleton, LoadError } from "@/components/bits"
import { Chips, Menu, type Option, SearchBox } from "@/components/list-bits"
import { ConnectDialog } from "@/components/mailboxes/connect-dialog"
import { MailboxesTable } from "@/components/mailboxes/mailboxes-table"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { pageIn, useListParams, useSearchBox } from "@/lib/list-params"
import { count } from "@/lib/numbers"
import { useMailboxes, usePanelState } from "@/lib/queries"
import type { MailboxAuth, MailboxesOnly, MailboxesQuery, MailboxesSort } from "../../../../src/panel/types.ts"

const ALL = "all"

const ONLY: readonly Option<MailboxesOnly | typeof ALL>[] = [
  { value: ALL, label: "All" },
  { value: "broken", label: "Reconnect" },
  { value: "unused", label: "No agents" },
]
const SORT: readonly Option<MailboxesSort>[] = [
  { value: "busiest", label: "Busiest first" },
  { value: "name", label: "By address" },
  { value: "newest", label: "Newest first" },
]

/** The list's choices. A change of one leaves `?tab=` out, which is this tab. */
function askOf(params: URLSearchParams): MailboxesQuery {
  return {
    q: params.get("q") || undefined,
    only: ONLY.find((one) => one.value === params.get("only") && one.value !== ALL)?.value as MailboxesOnly | undefined,
    sort: SORT.find((one) => one.value === params.get("sort") && one.value !== "busiest")?.value,
    page: pageIn(params),
  }
}

export function ConnectedTab() {
  const state = usePanelState()
  const { ask, change, clear } = useListParams(askOf)
  const mailboxes = useMailboxes(ask)
  const [text, setText] = useSearchBox(ask.q, (q) => change({ q }, true))
  const [connecting, setConnecting] = useState<{ id: string | null; address: string; auth: MailboxAuth | null } | null>(null)
  const full = state.data ? state.data.counts.mailboxes >= state.data.limits.mailboxes : false
  const connect = (
    <Button onClick={() => setConnecting({ id: null, address: "", auth: null })} disabled={full}>
      <PlusIcon data-icon="inline-start" />
      <span className="sm:hidden">Connect</span>
      <span className="max-sm:hidden">Connect a mailbox</span>
    </Button>
  )
  return (
    <>
      {state.isError ? (
        <LoadError error={state.error} retry={() => state.refetch()} />
      ) : mailboxes.isPending ? (
        <ListSkeleton />
      ) : mailboxes.isError ? (
        <LoadError error={mailboxes.error} retry={() => mailboxes.refetch()} />
      ) : mailboxes.data.counts.all === 0 && !ask.q ? (
        <Empty className="py-10">
          <EmptyHeader>
            <img src="/postal.webp" alt="" className="postal-art w-44 object-right" />
            <EmptyTitle>Connect your first mailbox</EmptyTitle>
            <EmptyDescription>Sign in at your provider, or use an app password for your JMAP or IMAP account. You choose which agents get access.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{connect}</EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={text} onChange={setText} label="Search mailboxes" />
            <Menu label="Sort mailboxes" picks={SORT} value={ask.sort ?? "busiest"} onChange={(sort) => change({ sort: sort === "busiest" ? undefined : sort })} />
            <div className="ml-auto">{connect}</div>
          </div>
          <Chips label="Which mailboxes" picks={ONLY} counts={mailboxes.data.counts} value={ask.only ?? ALL} onChange={(only) => change({ only: only === ALL ? undefined : only })} />
          <MailboxesTable page={mailboxes.data} waiting={mailboxes.isPlaceholderData} clear={clear} toPage={(page) => change({ page: page > 1 ? page : undefined })} reconnect={(row) => setConnecting({ id: row.id, address: row.address, auth: row.auth })} />
        </div>
      )}
      {full ? <p className="mt-4 text-sm text-muted-foreground">You have connected {count(state.data?.limits.mailboxes ?? 0)} mailboxes, the most one person can.</p> : null}
      {connecting && <ConnectDialog open mailboxId={connecting.id} address={connecting.address} auth={connecting.auth} onOpenChange={(open) => !open && setConnecting(null)} />}
    </>
  )
}
