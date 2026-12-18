// Mailboxes, in two tabs that are always there: the mailboxes the person connected, and their agent inboxes. Own domains are a page
// of their own (domains.tsx), linked beside the tabs, and `?tab=domains` opens it. The tab is `?tab=` in the address, and switching
// keeps the rest of it. A provider's sign-in comes back here and says how it went.
import { ArrowRightIcon, GlobeIcon } from "lucide-react"
import { useEffect } from "react"
import { Link, Navigate, useSearchParams } from "react-router"
import { ConnectedTab } from "@/components/mailboxes/connected-tab"
import { InboxesTab } from "@/components/mailboxes/inboxes"
import { PageHeader } from "@/components/shell"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "@/components/ui/toast"
import { useInboxes } from "@/lib/domain-queries"
import { count } from "@/lib/numbers"
import { usePanelState } from "@/lib/queries"
import type { SignInError } from "../../../src/panel/types.ts"

const TABS = [
  { value: "connected", label: "Connected" },
  { value: "inboxes", label: "Agent inboxes" },
] as const
type Tab = (typeof TABS)[number]["value"]
const FIRST: Tab = "connected"

/** What a provider's sign-in that came back without a mailbox means, by the code the Worker put in `?connect=`. */
const SIGN_IN_SAID: Record<SignInError, string> = {
  denied: "Mail access was not given. Approve every permission asked for, then try again.",
  expired: "The sign-in took too long or started in another browser. Try again.",
  admin_consent: "Your organization needs an admin to approve this app first. Ask your Microsoft 365 admin to grant admin consent for it, then try again.",
  wrong_tenant: "This Microsoft account may not use this app: it belongs to another organization, or your admin has not assigned the app to it. Sign in with the account of this address, or ask your admin to allow it.",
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

/** The tab the address names, and a way to another that keeps the rest of the address. */
function useTab(): [Tab, (tab: Tab) => void] {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((one) => one.value === params.get("tab"))?.value ?? FIRST
  const open = (next: Tab) =>
    setParams(
      (now) => {
        now.set("tab", next)
        return now
      },
      { preventScrollReset: true }
    )
  return [tab, open]
}

/** `?tab=domains`: own domains, answered by their page. */
const DOMAINS_TAB = "domains"

export function MailboxesView() {
  const [params] = useSearchParams()
  if (params.get("tab") === DOMAINS_TAB) return <Navigate to="/panel/domains" replace />
  return <MailboxTabs />
}

function MailboxTabs() {
  const [tab, open] = useTab()
  const state = usePanelState()
  const inboxes = useInboxes()
  useSignInResult()
  const counts: Record<Tab, number | undefined> = {
    connected: state.data?.counts.mailboxes,
    inboxes: inboxes.data?.rows.length,
  }
  return (
    <>
      <PageHeader title="Mailboxes" description="The mailboxes you connected, and the agent inboxes your agents use." />
      <Tabs value={tab} onValueChange={(next) => open(TABS.find((one) => one.value === next)?.value ?? FIRST)} className="gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="max-w-full justify-start overflow-x-auto">
            {TABS.map((one) => {
              const n = counts[one.value]
              return (
                <TabsTrigger key={one.value} value={one.value} className="flex-none px-2.5">
                  {one.label}
                  {n === undefined ? null : <span className="rounded-md bg-foreground/5 px-1.5 text-xs leading-5 tabular-nums">{count(n)}</span>}
                </TabsTrigger>
              )
            })}
          </TabsList>
          <Link to="/panel/domains" className="text-link text-sm">
            <GlobeIcon className="size-4" /> Domains <ArrowRightIcon className="size-4" />
          </Link>
        </div>
        <TabsContent value="connected">
          <ConnectedTab />
        </TabsContent>
        <TabsContent value="inboxes">
          <InboxesTab />
        </TabsContent>
      </Tabs>
    </>
  )
}
