// Step 1 of a domain's page: the TXT record that proves it is the person's, until when its value waits, one-click setup (and, for
// DNS on Cloudflare, every record written there with a one-time token), a check now, and the domain's recent checks and changes.
import { ClockIcon, RefreshCwIcon } from "lucide-react"
import { CloudflareRecords } from "@/components/domains/cloudflare-setup"
import { ConnectTool, Records } from "@/components/domains/dns-records"
import { ToneAlert } from "@/components/domains/marks"
import { History, Section, Tool, useCheckNow } from "@/components/domains/section"
import { OUTCOME, OWNERSHIP } from "@/lib/domain-words"
import { when } from "@/lib/time"
import { apexOf } from "../../../../src/domains/names.ts"
import type { DomainView } from "../../../../src/panel/types.ts"

const OWN_LABEL = "_mailvalet"

/** Relative ownership record name inside the registrable domain's DNS zone: `_mailvalet` for an apex, `_mailvalet.agents` for `agents.example.com`. */
function relativeOwn(name: string): { host: string; zone: string; sub: boolean } {
  const zone = apexOf(name) ?? name
  const suffix = `.${zone}`
  const sub = name.endsWith(suffix) ? name.slice(0, -suffix.length) : ""
  return { host: sub ? `${OWN_LABEL}.${sub}` : OWN_LABEL, zone, sub: sub.length > 0 }
}

/** A change of provider, credentials or DNS records invalidates setup links found before it. */
function scopeOf(view: DomainView): string {
  const changes = view.checks
    .filter((one) => one.kind === "provider")
    .map((one) => `${one.outcome}:${one.at}`)
    .join(",")
  const records = view.records
    .map((one) => `${one.purpose}:${one.type}:${one.name}:${one.value}:${one.priority ?? ""}`)
    .join("|")
  return `${view.id}:${view.provider}:${view.carrier}:${changes}:${records}`
}

export function OwnershipSection({ view }: { view: DomainView }) {
  const { button, result } = useCheckNow(view.id)
  const proof = view.records.filter((record) => record.purpose === "ownership")
  const scope = scopeOf(view)
  const relative = relativeOwn(view.name)
  const codeClass = "rounded-[5px] bg-muted px-1.5 py-px font-mono text-xs text-foreground"
  return (
    <Section
      id="own"
      n={1}
      title="Prove it's yours"
      said={OWNERSHIP[view.ownership]}
      desc={
        view.ownership === "pending"
          ? "Add this TXT record at your DNS host, then verify. It tells Mailvalet the domain is yours."
          : "This TXT record proves the domain is yours. Keep it in DNS: it is checked again every day, and a domain without it for 3 days lapses."
      }
    >
      {view.ownership === "lapsed" && !result ? (
        <ToneAlert tone="bad" title={OUTCOME.lapsed.title}>
          {OUTCOME.lapsed.said}
        </ToneAlert>
      ) : null}
      {view.claimEndsAt ? (
        <p className="flex items-start gap-2 text-[0.84375rem]">
          <ClockIcon className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>
            Add it by <b className="font-semibold">{when(view.claimEndsAt)}</b>. A check after that gives the domain a new value to add.
          </span>
        </p>
      ) : null}
      <Records records={proof} label="Ownership record" />
      <p className="text-[0.8125rem] text-muted-foreground">
        {relative.sub ? (
          <>
            Some DNS hosts add your zone (usually <code className={codeClass}>.{relative.zone}</code>) to the name for you. Leave off only that
            zone suffix, so in {relative.zone} type <code className={codeClass}>{relative.host}</code>.
          </>
        ) : (
          <>
            Some DNS hosts add <code className={codeClass}>.{relative.zone}</code> to the name for you. There, type only{" "}
            <code className={codeClass}>{relative.host}</code>.
          </>
        )}
      </p>
      <ConnectTool key={scope} id={view.id} scope={scope} />
      {view.cloudflare ? <CloudflareRecords view={view} /> : null}
      <Tool
        plain
        icon={RefreshCwIcon}
        title="Verify DNS"
        said="Checks the TXT record and the MX records now. DNS can take a few hours to show a new record."
        action={button("default")}
      />
      {result}
      <History checks={view.checks} />
    </Section>
  )
}
