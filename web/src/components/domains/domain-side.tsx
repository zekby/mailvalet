// Beside a domain's page: its agent inboxes, what is good to know about the checks, and removing it, asked for again inline.
import { ArrowRightIcon, BookOpenIcon, BotIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useRemoveDomain } from "@/lib/domain-queries"
import { count, many } from "@/lib/numbers"
import type { DomainView } from "../../../../src/panel/types.ts"

const CARD = "flex flex-col items-start gap-2.5 rounded-[1.125rem] border bg-card p-4.5"
const KICK = "flex items-center gap-1.5 text-[0.78125rem] font-semibold text-muted-foreground"

const INBOXES_SAY: Record<DomainView["ownership"], string> = {
  verified: "Make and name them in Agent inboxes, under Mailboxes.",
  pending: "Verify the domain first. Then make them in Agent inboxes.",
  lapsed: "They stopped. They start again once the proof is back.",
}

const GOOD_TO_KNOW = [
  "A TXT value waits 3 days. A check after that gives a new one.",
  "Verified domains are checked again every day.",
  "A check keeps only its outcome, for 30 days. Never what DNS answered.",
]

function Remove({ view }: { view: DomainView }) {
  const [asking, setAsking] = useState(false)
  const remove = useRemoveDomain()
  const navigate = useNavigate()
  const confirm = () =>
    remove.mutate(view.id, {
      onSuccess: () => {
        toast.add({ type: "success", title: `${view.name} was removed`, description: "Take its records out of DNS if you no longer need them." })
        navigate("/panel/domains", { replace: true })
      },
      onError: (error) => toast.add({ type: "error", title: "Not removed", description: saidOf(error) }),
    })
  if (!asking) {
    return (
      <>
        <p className={`${KICK} text-destructive`}>
          <Trash2Icon className="size-3.5" /> Remove
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">Takes the domain and its agent inboxes off Mailvalet.</p>
        <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/8" onClick={() => setAsking(true)}>
          <Trash2Icon data-icon="inline-start" /> Remove domain
        </Button>
      </>
    )
  }
  return (
    <div role="alertdialog" aria-labelledby="remove-title" className="flex w-full flex-col items-start gap-2 rounded-[0.875rem] border border-destructive/35 bg-destructive/6 p-3.5">
      <p id="remove-title" className="text-sm font-semibold wrap-anywhere">
        Remove {view.name}?
      </p>
      <p className="text-[0.8125rem] text-muted-foreground">
        {view.inboxes > 0 ? `Its ${many(view.inboxes, "agent inbox", "agent inboxes")} go too, with every agent's access to them. ` : ""}
        Mail already in your mailboxes stays. Take its records out of DNS yourself if you no longer need them.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="destructive" disabled={remove.isPending} onClick={confirm}>
          {remove.isPending ? <Spinner data-icon="inline-start" /> : null}
          Remove
        </Button>
        <Button size="sm" variant="ghost" autoFocus onClick={() => setAsking(false)}>
          Keep it
        </Button>
      </div>
    </div>
  )
}

export function DomainSide({ view }: { view: DomainView }) {
  return (
    <aside aria-label="About this domain" className="grid gap-3.5 sm:grid-cols-2 lg:sticky lg:top-21 lg:flex lg:flex-col">
      <div className={CARD}>
        <p className={KICK}>
          <BotIcon className="size-3.5" /> Agent inboxes here
        </p>
        <p className="text-[1.875rem] leading-none font-semibold tracking-[-0.04em] tabular-nums">{count(view.inboxes)}</p>
        <p className="text-[0.8125rem] text-muted-foreground">{INBOXES_SAY[view.ownership]}</p>
        <Button size="sm" variant="outline" render={<Link to="/panel/mailboxes?tab=inboxes" />} nativeButton={false}>
          Agent inboxes <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
      <div className={CARD}>
        <p className={KICK}>
          <BookOpenIcon className="size-3.5" /> Good to know
        </p>
        <ul className="flex flex-col gap-1.75 text-[0.8125rem] leading-normal text-muted-foreground">
          {GOOD_TO_KNOW.map((line) => (
            <li key={line} className="relative pl-3.5 before:absolute before:top-2 before:left-0.5 before:size-1.25 before:rounded-full before:bg-primary/55">
              {line}
            </li>
          ))}
        </ul>
      </div>
      <div className={`${CARD} sm:col-span-2 lg:col-span-1`}>
        <Remove view={view} />
      </div>
    </aside>
  )
}
