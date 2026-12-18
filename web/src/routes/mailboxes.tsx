// The mailboxes the person connected, a page at a time: connect one, connect one again, remove one. The Worker searches, narrows
// and orders the list (src/panel/queries/mailboxes.ts). A provider's sign-in comes back here and says how it went. Below them,
// the person's agent inboxes.
import { PlusIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { useSearchParams } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { ConnectDialog } from "@/components/mailboxes/connect-dialog"
import { InboxesSection } from "@/components/mailboxes/inboxes"
import { Chips, Menu, type Option, SearchBox } from "@/components/list-bits"
import { MailboxesTable } from "@/components/mailboxes/mailboxes-table"
import { PageHeader } from "@/components/shell"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { toast } from "@/components/ui/toast"
import { pageIn, useListParams, useSearchBox } from "@/lib/list-params"
import { count } from "@/lib/numbers"
import { useMailboxes, usePanelState } from "@/lib/queries"
import type { MailboxAuth, MailboxesOnly, MailboxesQuery, MailboxesSort, SignInError } from "../../../src/panel/types.ts"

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

/** What a provider's sign-in that came back without a mailbox means, by the code the Worker put in `?connect=`. */
const SIGN_IN_SAID: Record<SignInError, string> = {
  denied: "Mail access was not given. Approve every permission asked for, then try again.",
  expired: "The sign-in took too long or started in another browser. Try again.",
  wrong_account: "The mail server did not take that sign-in for this address. Choose the account of this address, and check that IMAP is on for it.",
  no_smtp: "We can read this mailbox, but its server did not take the sign-in for sending. SMTP sign-in may be off for this account.",
  unreachable: "The mail provider did not answer. Try again later.",
  too_many: "You have connected the most mailboxes one person can.",
  taken: "That account is already another of your mailboxes, so nothing changed. Sign in with the account of this mailbox's address.",
}

/** Tells once how a provider's sign-in ended, then takes its word out of the address. */
function useSignInResult() {
  const [params, setParams] = useSearchParams()
  const connected = params.get("connected")
  const failed = params.get("connect")
  useEffect(() => {
    if (!connected && !failed) return
    if (connected) toast.add({ type: "success", title: "Mailbox connected" })
    else toast.add({ type: "error", title: "Not connected", description: SIGN_IN_SAID[failed as SignInError] ?? SIGN_IN_SAID.expired })
    setParams(
      (now) => {
        now.delete("connected")
        now.delete("connect")
        return now
      },
      { replace: true }
    )
  }, [connected, failed, setParams])
}

function askOf(params: URLSearchParams): MailboxesQuery {
  return {
    q: params.get("q") || undefined,
    only: ONLY.find((one) => one.value === params.get("only") && one.value !== ALL)?.value as MailboxesOnly | undefined,
    sort: SORT.find((one) => one.value === params.get("sort") && one.value !== "busiest")?.value,
    page: pageIn(params),
  }
}

export function MailboxesView() {
  const state = usePanelState()
  const { ask, change, clear } = useListParams(askOf)
  const mailboxes = useMailboxes(ask)
  const [text, setText] = useSearchBox(ask.q, (q) => change({ q }, true))
  const [connecting, setConnecting] = useState<{ id: string | null; address: string; auth: MailboxAuth | null } | null>(null)
  useSignInResult()
  const full = state.data ? state.data.counts.mailboxes >= state.data.limits.mailboxes : false
  const connect = (
    <Button onClick={() => setConnecting({ id: null, address: "", auth: null })} disabled={full}>
      <PlusIcon data-icon="inline-start" />
      <span className="sm:hidden">Connect</span><span className="max-sm:hidden">Connect a mailbox</span>
    </Button>
  )
  return (
    <>
      <PageHeader
        title="Mailboxes"
        actions={state.data?.counts.mailboxes ? connect : null}
      />
      {state.isError ? <LoadError error={state.error} retry={() => state.refetch()} /> : mailboxes.isPending ? (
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
          </div>
          <Chips label="Which mailboxes" picks={ONLY} counts={mailboxes.data.counts} value={ask.only ?? ALL} onChange={(only) => change({ only: only === ALL ? undefined : only })} />
          <MailboxesTable page={mailboxes.data} waiting={mailboxes.isPlaceholderData} clear={clear} toPage={(page) => change({ page: page > 1 ? page : undefined })} reconnect={(row) => setConnecting({ id: row.id, address: row.address, auth: row.auth })} />
        </div>
      )}
      {full ? <p className="mt-4 text-sm text-muted-foreground">You have connected {count(state.data?.limits.mailboxes ?? 0)} mailboxes, the most one person can.</p> : null}
      <InboxesSection />
      {connecting && <ConnectDialog open mailboxId={connecting.id} address={connecting.address} auth={connecting.auth} onOpenChange={(open) => !open && setConnecting(null)} />}
    </>
  )
}
