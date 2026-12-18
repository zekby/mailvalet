// "Set up with Cloudflare" on a domain's page (src/domains/cloudflare-setup.ts): a link that opens Cloudflare's token form with the
// permissions filled in, the token pasted here, and the setup done in one go. The token lives in this component's state only, goes
// to Mailvalet for this one request, and is cleared when the setup ends. A catch-all in use is replaced only after a yes, and DNS
// that has not caught up yet is checked again a few times by itself.
import { CloudIcon, ExternalLinkIcon, LockIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { ToneAlert } from "@/components/domains/marks"
import { PANEL } from "@/components/domains/provider-panels"
import { Tool } from "@/components/domains/section"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { PanelError, saidOf } from "@/lib/api"
import { useCloudflareSetup, useVerifyDomain } from "@/lib/domain-queries"
import { OUTCOME } from "@/lib/domain-words"
import { many } from "@/lib/numbers"
import { type CloudflareSetupKind, tokenTemplate } from "../../../../src/domains/cloudflare-token.ts"
import { apexOf } from "../../../../src/domains/names.ts"
import type { DomainCloudflareSet, DomainView } from "../../../../src/panel/types.ts"

/** DNS may still answer from before the records were written: the domain is checked again this often, this many times. */
const RECHECK_MS = 20_000
const RECHECKS = 3
/** The shortest token Cloudflare makes. */
const TOKEN_MIN = 32

const WORDS: Record<CloudflareSetupKind, { button: string; says: string; done: string }> = {
  relay: {
    button: "Set up with Cloudflare",
    says: "Mailvalet deploys a relay Worker of this domain's own, turns on Email Routing, sends its catch-all to the Worker, and adds the TXT record.",
    done: "Mail comes in through your Cloudflare",
  },
  records: {
    button: "Write the records",
    says: "Mailvalet adds the records on this page to your Cloudflare zone. It changes only records it wrote, and stops when another record is in the way.",
    done: "The records are in your Cloudflare zone",
  },
}

/** Checks the domain again a few times while DNS still answers that its new record is missing. */
function useRecheck(id: string, missing: boolean) {
  const { mutate, isPending, data } = useVerifyDomain()
  const [left, setLeft] = useState(RECHECKS)
  const outcome = data?.outcome ?? (missing ? "record_missing" : null)
  const waiting = outcome === "record_missing" && left > 0
  useEffect(() => {
    if (!waiting || isPending) return
    const timer = setTimeout(() => {
      setLeft((was) => was - 1)
      mutate(id)
    }, RECHECK_MS)
    return () => clearTimeout(timer)
  }, [waiting, isPending, id, mutate])
  return { outcome, waiting }
}

function Done({ view, kind, done }: { view: DomainView; kind: CloudflareSetupKind; done: DomainCloudflareSet }) {
  const recheck = useRecheck(view.id, done.outcome === "record_missing")
  const found = OUTCOME[recheck.outcome ?? done.outcome]
  const deleteToken = (
    <Button size="sm" variant="outline" render={<a href={done.tokens} target="_blank" rel="noreferrer" />} nativeButton={false}>
      Delete the one-time token <ExternalLinkIcon data-icon="inline-end" />
    </Button>
  )
  return (
    <div className={PANEL}>
      <ToneAlert tone="ok" title={WORDS[kind].done} action={deleteToken}>
        {done.script ? (
          <>
            The relay Worker is <code className="font-mono">{done.script}</code>.{" "}
          </>
        ) : null}
        {many(done.wrote, "DNS record")} written. Mailvalet kept no token: delete it in Cloudflare now.
      </ToneAlert>
      {done.literalRules > 0 ? (
        <ToneAlert tone="wait" title="Some addresses keep their own rule">
          Cloudflare has a routing rule of its own for {many(done.literalRules, "address", "addresses")}. Mail to those never reaches an agent inbox of the same name.
        </ToneAlert>
      ) : null}
      {recheck.waiting ? (
        <ToneAlert tone="wait" title="DNS is catching up">
          The records are in place. DNS can take a few minutes to show a new one, so Mailvalet checks again by itself.
        </ToneAlert>
      ) : (
        <ToneAlert tone={found.tone} title={found.title}>
          {found.said}
        </ToneAlert>
      )}
    </div>
  )
}

/** Records and provider/carrier this setup covered: when the domain later needs different records, a past completion gives way to the form. */
const planKey = (view: DomainView): string =>
  `${view.id}:${view.provider}:${view.carrier}:${view.records.map((one) => `${one.purpose}:${one.type}:${one.name}:${one.value}:${one.priority ?? ""}`).join("|")}`

export function CloudflareSetup({ view, kind }: { view: DomainView; kind: CloudflareSetupKind }) {
  const [token, setToken] = useState("")
  const [done, setDone] = useState<{ answer: DomainCloudflareSet; key: string } | null>(null)
  const [confirmSaid, setConfirmSaid] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const setup = useCloudflareSetup()
  const key = planKey(view)
  useEffect(() => {
    if (done && done.key !== key) setDone(null)
  }, [done, key])
  if (done && done.key === key) return <Done view={view} kind={kind} done={done.answer} />
  const typed = token.trim()
  const zone = apexOf(view.name) ?? view.name
  const asked = confirmSaid !== null
  const run = (replaceCatchAll: boolean) => {
    setFailed(null)
    setConfirmSaid(null)
    setup.mutate(
      { id: view.id, body: { token: typed, setup: kind, replaceCatchAll } },
      {
        onSuccess: (answer) => {
          setToken("")
          setup.reset()
          setDone({ answer, key: planKey(answer.view) })
        },
        onError: (error) => {
          setup.reset()
          if (!replaceCatchAll && error instanceof PanelError && error.code === "catch_all_in_use") {
            setConfirmSaid(saidOf(error))
            return
          }
          setToken("")
          setFailed(saidOf(error))
        },
      }
    )
  }
  const keep = () => {
    setToken("")
    setConfirmSaid(null)
    setFailed(null)
    setup.reset()
  }
  return (
    <form
      className={PANEL}
      onSubmit={(event) => {
        event.preventDefault()
        if (typed.length >= TOKEN_MIN) run(false)
      }}
    >
      <p className="text-[0.8125rem] text-muted-foreground">{WORDS[kind].says}</p>
      <div className="flex flex-col items-start gap-1.5">
        <Button size="sm" variant="outline" render={<a href={tokenTemplate(kind, view.name)} target="_blank" rel="noreferrer" />} nativeButton={false}>
          <CloudIcon data-icon="inline-start" /> Make a one-time token <ExternalLinkIcon data-icon="inline-end" />
        </Button>
        <p className="text-[0.8125rem] text-muted-foreground">
          Cloudflare opens with the permissions filled in. Under Zone Resources pick {zone}, create the token, and paste it here.
        </p>
      </div>
      <Field>
        <FieldLabel htmlFor={`cloudflare-token-${kind}`}>Cloudflare API token</FieldLabel>
        <Input
          id={`cloudflare-token-${kind}`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          value={token}
          onChange={(event) => {
            setToken(event.target.value)
            if (failed) setFailed(null)
            if (confirmSaid) setConfirmSaid(null)
          }}
        />
        <FieldDescription>
          <LockIcon className="mr-1 inline size-3 align-[-1px]" />
          Sent to Cloudflare for this setup only. Mailvalet keeps it nowhere, and this page forgets it when the setup ends.
        </FieldDescription>
      </Field>
      {asked ? (
        <ToneAlert
          tone="wait"
          title="Replace the catch-all?"
          action={
            <>
              <Button size="sm" disabled={setup.isPending} onClick={() => run(true)}>
                {setup.isPending ? <Spinner data-icon="inline-start" /> : null} Replace it
              </Button>
              <Button size="sm" variant="ghost" onClick={keep}>
                Keep it
              </Button>
            </>
          }
        >
          {confirmSaid} Mail to addresses with a rule of their own keeps its way.
        </ToneAlert>
      ) : failed ? (
        <ToneAlert tone="bad" title="Not set up">
          {failed}
        </ToneAlert>
      ) : null}
      {asked ? null : (
        <Button type="submit" size="sm" className="self-start" disabled={setup.isPending || typed.length < TOKEN_MIN}>
          {setup.isPending ? <Spinner data-icon="inline-start" /> : <CloudIcon data-icon="inline-start" />}
          {WORDS[kind].button}
        </Button>
      )}
    </form>
  )
}

/** Step 1's row for a domain whose DNS is on Cloudflare: every record on the page written there with a one-time token. */
export function CloudflareRecords({ view }: { view: DomainView }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Tool
        icon={CloudIcon}
        title="Write the records in Cloudflare"
        said={`${view.name} has its DNS on Cloudflare. Mailvalet can add the records on this page there with a one-time token.`}
        action={
          <Button size="sm" variant="outline" onClick={() => setOpen(!open)}>
            {open ? "Close" : "Write them"}
          </Button>
        }
      />
      {open ? <CloudflareSetup view={view} kind="records" /> : null}
    </>
  )
}
