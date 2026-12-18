// Every agent the person let in, a page at a time. The Worker searches, narrows and orders the list (src/panel/queries/agents.ts).
import { InboxIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { AddAgent } from "@/components/agents/add-agent"
import { AgentsTable } from "@/components/agents/agents-table"
import { ListSkeleton, LoadError } from "@/components/bits"
import { Chips, Menu, type Option, SearchBox } from "@/components/list-bits"
import { PageHeader } from "@/components/shell"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { pageIn, useListParams, useSearchBox } from "@/lib/list-params"
import { useAgents, usePanelState } from "@/lib/queries"
import type { AgentsOnly, AgentsQuery, AgentsSort } from "../../../src/panel/types.ts"

const ALL = "all"

const ONLY: readonly Option<AgentsOnly | typeof ALL>[] = [
  { value: ALL, label: "All" },
  { value: "active", label: "Active today" },
  { value: "approval", label: "Ask first" },
  { value: "automatic", label: "Auto-send" },
  { value: "none", label: "No access" },
  { value: "quiet", label: "Inactive" },
]
const SORT: readonly Option<AgentsSort>[] = [
  { value: "busiest", label: "Busiest first" },
  { value: "latest", label: "Newest call first" },
  { value: "name", label: "By name" },
]

function askOf(params: URLSearchParams): AgentsQuery {
  return {
    q: params.get("q") || undefined,
    only: ONLY.find((one) => one.value === params.get("only") && one.value !== ALL)?.value as AgentsOnly | undefined,
    sort: SORT.find((one) => one.value === params.get("sort") && one.value !== "busiest")?.value,
    page: pageIn(params),
  }
}

export function AgentsView() {
  const state = usePanelState()
  const { ask, change, clear } = useListParams(askOf)
  const agents = useAgents(ask)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useSearchBox(ask.q, (q) => change({ q }, true))
  const add = (
    <Button onClick={() => setAdding(true)}>
      <PlusIcon data-icon="inline-start" />
      Add an agent
    </Button>
  )
  return (
    <>
      <PageHeader title="Agents" actions={state.data?.counts.agents ? add : null} />
      <div className="flex flex-col gap-4">
        {state.data?.counts.mailboxes === 0 && state.data.counts.agents > 0 ? (
          <Alert>
            <InboxIcon />
            <AlertTitle>Connect a mailbox first</AlertTitle>
            <AlertDescription>An agent can only reach mailboxes you connected here.</AlertDescription>
            <AlertAction>
              <Button size="sm" render={<Link to="/panel/mailboxes" />} nativeButton={false}>
                Connect a mailbox
              </Button>
            </AlertAction>
          </Alert>
        ) : null}
        {state.isError ? <LoadError error={state.error} retry={() => state.refetch()} /> : agents.isPending ? (
          <ListSkeleton />
        ) : agents.isError ? (
          <LoadError error={agents.error} retry={() => agents.refetch()} />
        ) : agents.data.counts.all === 0 && !ask.q ? (
          <Empty className="py-10">
            <EmptyHeader>
              <img src="/postal.webp" alt="" className="postal-art w-44" />
              <EmptyTitle>No agents yet</EmptyTitle>
              <EmptyDescription>Connect Mailvalet from your AI app or create a key. Each agent has its own mailbox permissions.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{add}</EmptyContent>
          </Empty>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <SearchBox value={text} onChange={setText} label="Search agents" />
              <Menu label="Sort agents" picks={SORT} value={ask.sort ?? "busiest"} onChange={(sort) => change({ sort: sort === "busiest" ? undefined : sort })} />
            </div>
            <Chips label="Which agents" picks={ONLY} counts={agents.data.counts} value={ask.only ?? ALL} onChange={(only) => change({ only: only === ALL ? undefined : only })} />
            <AgentsTable page={agents.data} waiting={agents.isPlaceholderData} clear={clear} toPage={(page) => change({ page: page > 1 ? page : undefined })} />
          </>
        )}
      </div>
      {state.data ? <AddAgent open={adding} onOpenChange={setAdding} state={state.data} /> : null}
    </>
  )
}
