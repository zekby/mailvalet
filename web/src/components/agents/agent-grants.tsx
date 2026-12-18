// The mailboxes one agent has access to, a page at a time, and the way to give it one more.
import { ChevronRightIcon, LockKeyholeIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { cn } from "cn"
import { LevelBadge, ListSkeleton, LoadError } from "@/components/bits"
import { MailboxFace } from "@/components/face"
import { Pager, SearchBox } from "@/components/list-bits"
import { NamePick } from "@/components/name-pick"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { LEVEL_COPY } from "@/lib/levels"
import { useGrants } from "@/lib/queries"
import { rulesLine } from "@/lib/rules-line"
import { when } from "@/lib/time"
import { useDebounced } from "@/lib/use-debounced"
import type { AgentName, GrantRow, Level } from "../../../../src/panel/types.ts"

const SEARCH_WAIT_MS = 250

const editorOf = (clientId: string, mailboxId: string): string => `/panel/agents/${encodeURIComponent(clientId)}/${encodeURIComponent(mailboxId)}`

/** `connected`: how many mailboxes the person has. */
export function AgentGrants({ agent, connected }: { agent: AgentName; connected: number }) {
  const navigate = useNavigate()
  const [text, setText] = useState("")
  const [page, setPage] = useState(1)
  const q = useDebounced(text.trim(), SEARCH_WAIT_MS)
  const grants = useGrants(agent.clientId, { q: q || undefined, page: page > 1 ? page : undefined })
  const give = <NamePick kind="mailboxes" label={agent.mailboxes ? "Add mailbox access" : "Choose a mailbox"} variant="default" without={agent.clientId} onChange={(mailboxId) => mailboxId && navigate(editorOf(agent.clientId, mailboxId))} />
  return (
    <section aria-labelledby="access" className="flex flex-col gap-4">
      <div className={cn("flex flex-wrap items-center gap-2", !agent.mailboxes && "sr-only")}>
        <h2 id="access" className="section-title mr-auto">
          Mailbox access
        </h2>
        {agent.mailboxes > 0 && agent.mailboxes < connected ? <div className="max-sm:w-full">{give}</div> : null}
      </div>
      {connected === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No mailboxes connected</EmptyTitle>
            <EmptyDescription>Connect a mailbox, then come back to choose what this agent may do there.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button render={<Link to="/panel/mailboxes" />} nativeButton={false}>
              Connect a mailbox
            </Button>
          </EmptyContent>
        </Empty>
      ) : agent.mailboxes === 0 ? (
        <div className="isolate grid gap-5 rounded-2xl border bg-card p-5 sm:grid-cols-[1fr_10rem] sm:items-center sm:px-8 sm:py-7">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">No mailbox access yet</h3>
            <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">Choose a mailbox, then decide what this agent can read, draft or send.</p>
            <div className="mt-5 sm:w-fit">{give}</div>
            <p className="mt-3 flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
              <LockKeyholeIcon className="size-3.5 shrink-0" /> Access starts only after you save.
            </p>
          </div>
          <img src="/postal.webp" alt="" className="postal-art w-full object-right max-sm:hidden" />
        </div>
      ) : grants.isPending ? (
        <ListSkeleton rows={2} />
      ) : grants.isError ? (
        <LoadError error={grants.error} retry={() => grants.refetch()} />
      ) : (
        <div className={cn("flex flex-col gap-3 transition-opacity", grants.isPlaceholderData && "opacity-60")}>
          {agent.mailboxes > grants.data.size ? (
            <SearchBox
              value={text}
              onChange={(next) => {
                setText(next)
                setPage(1)
              }}
              label={`Search its ${agent.mailboxes} mailboxes`}
              className="max-w-sm"
            />
          ) : null}
          {grants.data.rows.length === 0 ? (
            <p className="rounded-xl border px-4 py-6 text-center text-sm text-muted-foreground">No mailbox it has access to fits what you typed.</p>
          ) : (
            <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
              {grants.data.rows.map((row) => (
                <li key={row.mailboxId}>
                  <GrantLine row={row} to={editorOf(agent.clientId, row.mailboxId)} />
                </li>
              ))}
            </ul>
          )}
          {grants.data.total > grants.data.size ? <Pager page={grants.data.page} size={grants.data.size} shown={grants.data.rows.length} total={grants.data.total} toPage={setPage} /> : null}
        </div>
      )}
    </section>
  )
}

/** Why an agent inbox's grant opens less than was saved: this copy sends no mail from inboxes, or the inbox's domain is not the person's now. */
function cappedLine(level: Level, effective: Level | null): string {
  if (effective === null) return "This agent inbox's domain is not yours on this Mailvalet now, so this access opens nothing."
  return `Saved as ${LEVEL_COPY[level].label}. This Mailvalet sends no mail from agent inboxes, so it opens ${LEVEL_COPY[effective].label} now.`
}

function GrantLine({ row, to }: { row: GrantRow; to: string }) {
  return (
    <Link to={to} aria-label={`Edit access for ${row.address}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-4 text-sm hover:bg-accent/50 focus-visible:-outline-offset-2 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:px-5">
      <MailboxFace address={row.address} server={row.server} />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-semibold">{row.address}</p>
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">{rulesLine(row.level, row.rules)} · {row.expiresAt ? "Expires " + when(row.expiresAt) : "No expiration"}</p>
        {row.problem && <p className="mt-1 flex gap-1 text-warning">
          <TriangleAlertIcon className="size-4" />{row.problem === "rules" ? "Save these permissions again to restore access." : "Reconnect this mailbox."}
        </p>}
        {!row.problem && row.effective !== row.level && <p className="mt-1 flex gap-1 text-warning">
          <TriangleAlertIcon className="size-4" />{cappedLine(row.level, row.effective)}
        </p>}
      </div>
      <LevelBadge level={row.effective ?? "none"} className="max-sm:col-start-2" />
      <ChevronRightIcon className="size-4 text-muted-foreground max-sm:col-start-3 max-sm:row-start-1" />
    </Link>
  )
}
