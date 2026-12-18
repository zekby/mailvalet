// Step 2 of a domain's page: how its mail comes in. The ways this copy offers as cards (the free ones first), the one that fits the
// domain's DNS picked and marked while it has none, what the picked one needs, and, once one is set, the MX records it asks for
// and a check of them now. The relay is set up in one go with Cloudflare; by hand stays one click away.
import type { LucideIcon } from "lucide-react"
import { BuildingIcon, CloudIcon, InboxIcon, InfoIcon, KeyRoundIcon, ServerIcon, SparklesIcon } from "lucide-react"
import { useState } from "react"
import { CloudflareSetup } from "@/components/domains/cloudflare-setup"
import { Records } from "@/components/domains/dns-records"
import { OptionCard, type Tag } from "@/components/domains/option-card"
import { ResendPanel, SimplePanel } from "@/components/domains/provider-panels"
import { RelayPanel } from "@/components/domains/relay-panel"
import { Section, useCheckNow } from "@/components/domains/section"
import { StatePill } from "@/components/mailboxes/state-pill"
import { RadioGroup } from "@/components/ui/radio-group"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useSetProvider } from "@/lib/domain-queries"
import { PROVIDER, RECEIVING, receivingState } from "@/lib/domain-words"
import type { ChosenProvider, DomainProvider, DomainProviderBody, DomainView, Receiving } from "../../../../src/panel/types.ts"

/** The free ways first. */
const ORDER: readonly ChosenProvider[] = ["relay", "resend", "cloudflare", "mta"]

const LOOK: Record<ChosenProvider, { icon: LucideIcon; tags: readonly Tag[]; records: string }> = {
  relay: { icon: CloudIcon, tags: [{ text: "Free", free: true }, { text: "Email Routing + relay Worker" }], records: "Email Routing adds these for you." },
  resend: { icon: KeyRoundIcon, tags: [{ text: "Free tier", free: true }, { text: "Your API key" }], records: "From your Resend account." },
  cloudflare: { icon: BuildingIcon, tags: [{ text: "Email Routing" }], records: "Email Routing adds these for you." },
  mta: { icon: ServerIcon, tags: [{ text: "MTA Hooks" }], records: "Point every MX record here." },
}

/** The way that fits the domain's DNS: the relay at a Cloudflare apex whose mail goes nowhere else, Resend anywhere else. */
function fitOf(view: DomainView, providers: readonly ChosenProvider[]): ChosenProvider | null {
  const fit = view.cloudflare?.relay ? "relay" : "resend"
  return providers.includes(fit) ? fit : null
}

/** Why the fitting way fits, when DNS told. */
function fitSaid(view: DomainView): string | null {
  if (view.cloudflare?.relay) return `${view.name} has its DNS on Cloudflare, so the relay sets up there in one go.`
  if (!view.cloudflare) return null
  const why = view.apexConflict ? "its mail already goes elsewhere" : "Email Routing sends every address to a Worker only at the top of a zone"
  return `${view.name} has its DNS on Cloudflare, but ${why}. Resend brings agent mail in, and step 1 writes its records in Cloudflare.`
}

const RECORDS_SAID: Record<Receiving, string> = {
  unchecked: "Not checked yet. Every MX record must name these hosts.",
  ready: "Every MX record names these hosts. Mail comes in.",
  failing: "Some MX records name other hosts, or none are set yet.",
}

export function ReceivingSection({ view, providers }: { view: DomainView; providers: ChosenProvider[] }) {
  const fit = view.provider === "none" ? fitOf(view, providers) : null
  const [picked, setPicked] = useState<DomainProvider>(fit ?? view.provider)
  const [byHand, setByHand] = useState(false)
  const set = useSetProvider()
  const { button, result } = useCheckNow(view.id)
  const apply = (body: DomainProviderBody) =>
    set.mutate(
      { id: view.id, body },
      {
        onSuccess: () => toast.add({ type: "success", title: `Mail comes in through ${PROVIDER[body.provider].label}`, description: "Add the records below, then verify." }),
        onError: (error) => toast.add({ type: "error", title: "Not changed", description: saidOf(error) }),
      }
    )
  const shown = ORDER.filter((one) => providers.includes(one) || one === view.provider)
  const receiving = view.records.filter((record) => record.purpose === "receiving")
  return (
    <Section
      id="in"
      n={2}
      title="Bring its mail in"
      said={receivingState(view)}
      desc="Choose where its MX records point. Mail comes in free through your own Cloudflare or your own Resend."
    >
      <RadioGroup aria-label="How mail comes in" value={picked} onValueChange={(next) => setPicked(next as DomainProvider)} className="grid gap-2.5 sm:grid-cols-2">
        {shown.map((one) => (
          <OptionCard
            key={one}
            group="provider"
            value={one}
            icon={LOOK[one].icon}
            title={PROVIDER[one].label}
            says={PROVIDER[one].says}
            tags={one === fit ? [{ text: "Fits this domain", free: true }, ...LOOK[one].tags] : LOOK[one].tags}
            inUse={one === view.provider}
          />
        ))}
      </RadioGroup>
      {fit && picked === fit && fitSaid(view) ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          <SparklesIcon className="mr-1.5 inline size-3.5 align-[-2px] text-primary" />
          {fitSaid(view)}
        </p>
      ) : null}
      {picked === "none" ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          <InfoIcon className="mr-1.5 inline size-3.5 align-[-2px]" />
          {PROVIDER.none.says} The records it needs show here once you do.
        </p>
      ) : view.provider !== "none" && picked !== view.provider ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          <InfoIcon className="mr-1.5 inline size-3.5 align-[-2px]" />
          Mail comes in through {PROVIDER[view.provider].label} until you switch. A new way sets receiving back to Not checked until the next check.
        </p>
      ) : null}
      {picked === "none" ? null : picked === "relay" ? (
        <>
          <CloudflareSetup view={view} kind="relay" />
          <details open={byHand || Boolean(set.data?.secret)} onToggle={(event) => setByHand(event.currentTarget.open)}>
            <summary className="cursor-pointer text-[0.8125rem] font-medium text-muted-foreground">Set it up by hand instead</summary>
            <div className="mt-3">
              <RelayPanel view={view} secret={set.data?.secret ?? null} pending={set.isPending} make={() => apply({ provider: "relay" })} copied={() => set.reset()} />
            </div>
          </details>
        </>
      ) : picked === "resend" ? (
        <ResendPanel inUse={view.provider === "resend"} pending={set.isPending} connect={(key) => apply({ provider: "resend", key })} />
      ) : (
        <SimplePanel provider={picked} inUse={picked === view.provider} pending={set.isPending} use={() => apply({ provider: picked })} />
      )}
      {view.provider === "none" ? null : (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <p className="flex items-center gap-1.5 text-[0.78125rem] font-semibold text-muted-foreground">
              <InboxIcon className="size-3.5" /> Records for receiving
            </p>
            <span className="text-[0.8125rem] text-muted-foreground">{LOOK[view.provider].records}</span>
          </div>
          <Records records={receiving} label="Receiving records" empty="Resend lists its records here once your key is connected." />
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <p className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
              <StatePill tone={RECEIVING[view.receiving].tone} value={RECEIVING[view.receiving].label} />
              {RECORDS_SAID[view.receiving]}
            </p>
            {button("outline")}
          </div>
          {result}
        </div>
      )}
    </Section>
  )
}
