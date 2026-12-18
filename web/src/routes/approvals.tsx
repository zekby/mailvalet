import { useState } from "react"
import { ListSkeleton, LoadError } from "@/components/bits"
import { AsksList } from "@/components/approvals/asks-list"
import { Chips, FilterButton, type Option } from "@/components/list-bits"
import { NamePick } from "@/components/name-pick"
import { PageHeader } from "@/components/shell"
import { Button } from "@/components/ui/button"
import { pageIn, useListParams } from "@/lib/list-params"
import { useAsks, usePanelState } from "@/lib/queries"
import type { AsksOnly, AsksQuery } from "../../../src/panel/types.ts"

const WAITING = "waiting"

const ONLY: readonly Option<AsksOnly>[] = [
  { value: WAITING, label: "Waiting" },
  { value: "sent", label: "Sent" },
  { value: "declined", label: "Declined" },
  { value: "failed", label: "Failed" },
]

function askOf(params: URLSearchParams): AsksQuery {
  return {
    only: ONLY.find((one) => one.value === params.get("only") && one.value !== WAITING)?.value,
    agent: params.get("agent") || undefined,
    mailbox: params.get("mailbox") || undefined,
    page: pageIn(params),
  }
}

export function ApprovalsView() {
  const state = usePanelState()
  const [filters, setFilters] = useState(false)
  const { ask, change } = useListParams(askOf)
  const asks = useAsks(ask)
  const narrowed = ask.agent !== undefined || ask.mailbox !== undefined
  return (
    <>
      <PageHeader
        title="Approvals"
        actions={<FilterButton open={filters} toggle={() => setFilters(!filters)} active={[ask.agent, ask.mailbox].filter(Boolean).length} />}
      />
      {asks.isPending ? (
        <ListSkeleton rows={2} />
      ) : asks.isError ? (
        <LoadError error={asks.error} retry={() => asks.refetch()} />
      ) : (
        <div className="-mt-2 flex flex-col gap-5 sm:gap-6">
          <Chips label="Which sends" picks={ONLY} counts={asks.data.counts} value={ask.only ?? WAITING} onChange={(only) => change({ only: only === WAITING ? undefined : only })} />
          <div id="filters" hidden={!filters} className="flex flex-wrap items-center gap-2">
            <NamePick kind="agents" label="Agent" every="Every agent" value={ask.agent} onChange={(agent) => change({ agent })} />
            <NamePick kind="mailboxes" label="Mailbox" every="Every mailbox" value={ask.mailbox} onChange={(mailbox) => change({ mailbox })} />
            {narrowed ? (
              <Button variant="ghost" size="sm" onClick={() => change({ agent: undefined, mailbox: undefined })}>
                Clear filters
              </Button>
            ) : null}
          </div>
          <AsksList waiting={!ask.only} paused={state.data?.paused ?? true} retry={() => asks.refetch()} refreshing={asks.isFetching} page={asks.data} loading={asks.isPlaceholderData} narrowed={narrowed} noticesByMail={state.data?.noticesByMail ?? false} toPage={(page) => change({ page: page > 1 ? page : undefined })} />
        </div>
      )}
    </>
  )
}
