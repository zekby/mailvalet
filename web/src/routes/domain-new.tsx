// Adding a domain, on a page of its own: the name (a subdomain suggested for a registrable domain), why a subdomain keeps the
// person's mail where it is, the addresses it would give, and what its page asks next. Adding opens that page (domain.tsx).
import { ArrowLeftIcon, ArrowRightIcon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { ListSkeleton, LoadError } from "@/components/bits"
import { Envelope, NextSteps } from "@/components/domains/add-envelope"
import { NameField, NamePick, NameRefused } from "@/components/domains/add-name"
import { WhySubdomain } from "@/components/domains/add-why"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { LABELS, type Label, nameToAdd, refusalOf, typedDomain } from "@/lib/domain-name"
import { useAddDomain, useDomains } from "@/lib/domain-queries"

const BAD_NAME = { said: "Give a domain name, like agents.example.com." }

export function NewDomainView() {
  const domains = useDomains()
  const add = useAddDomain()
  const navigate = useNavigate()
  const [text, setText] = useState("")
  const [label, setLabel] = useState<Label>(LABELS[0])
  const [keepApex, setKeepApex] = useState(false)
  const [tried, setTried] = useState(false)
  if (domains.isPending) return <ListSkeleton rows={2} />
  if (domains.isError) return <LoadError error={domains.error} retry={() => domains.refetch()} />
  const typed = typedDomain(text)
  const name = typed ? nameToAdd(typed, label, keepApex) : null
  const refusal = name ? refusalOf(name, domains.data) : text.trim() && tried ? BAD_NAME : null
  const apexChosen = typed !== null && typed.apex && keepApex
  const retype = (next: string) => {
    setText(next)
    setTried(false)
  }
  const pickLabel = (next: Label) => {
    setLabel(next)
    setKeepApex(false)
  }
  const submit = () => {
    setTried(true)
    if (!name || refusal || add.isPending) return
    add.mutate(
      { name },
      {
        onSuccess: (view) => {
          toast.add({ type: "success", title: `Added ${view.name}`, description: "Everything it needs is on this page." })
          navigate(`/panel/domains/${view.id}`)
        },
      }
    )
  }
  return (
    <div className="flex flex-col gap-4.5">
      <Link to="/panel/domains" className="text-link self-start text-sm">
        <ArrowLeftIcon className="size-4" /> Domains
      </Link>
      <form
        className="flex flex-col gap-5.5 md:grid md:grid-cols-[minmax(0,1fr)_18.5rem] md:items-start md:gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-16"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="flex flex-col gap-5.5">
          <div>
            <p className="text-[0.78125rem] font-semibold text-muted-foreground">New domain</p>
            <h1 className="mt-2.5 max-w-[16ch] text-[1.875rem] leading-[1.06] font-semibold tracking-[-0.04em] sm:text-[2.375rem]">
              Give your agents an address of their own
            </h1>
            <p className="mt-3 max-w-xl text-[0.9375rem] leading-relaxed text-muted-foreground">
              Agents get inboxes on a domain you own. You prove it in DNS, then choose how its mail comes in and goes out.
            </p>
          </div>
          <div className="flex flex-col gap-3" aria-live="polite">
            <NameField text={text} onText={retype} onLeave={() => setTried(text.trim() !== "")} looksRight={name !== null && refusal === null} />
            {typed ? <NamePick typed={typed} label={label} keepApex={keepApex} onLabel={pickLabel} onKeepApex={setKeepApex} /> : null}
            {refusal ? <NameRefused refusal={refusal} /> : null}
          </div>
          <div className="md:hidden">
            <Envelope name={refusal ? null : name} />
          </div>
          <WhySubdomain parent={typed?.parent ?? "example.com"} agents={name ?? typed?.name ?? "agents.example.com"} apexChosen={apexChosen} />
          <div className="md:hidden">
            <NextSteps name={refusal ? null : name} />
          </div>
          {add.isError ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>Not added</AlertTitle>
              <AlertDescription>{saidOf(add.error)}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="submit" size="lg" disabled={!text.trim() || (refusal !== null && refusal !== BAD_NAME) || add.isPending}>
              {add.isPending ? <Spinner data-icon="inline-start" /> : null}
              Add and set up
              {add.isPending ? null : <ArrowRightIcon data-icon="inline-end" />}
            </Button>
            <Button type="button" size="lg" variant="ghost" render={<Link to="/panel/domains" />} nativeButton={false}>
              Cancel
            </Button>
            {name && !refusal ? (
              <p className="basis-full text-[0.8125rem] text-muted-foreground">
                Adds <b className="font-mono font-semibold text-foreground">{name}</b>. Nothing changes in your DNS yet.
              </p>
            ) : null}
          </div>
        </div>
        <aside aria-label="What it gives" className="flex flex-col gap-5.5 max-md:hidden md:sticky md:top-21">
          <Envelope name={refusal ? null : name} />
          <NextSteps name={refusal ? null : name} />
        </aside>
      </form>
    </div>
  )
}
