// The name on the Add domain page: one large field, then for a registrable domain the subdomain to add in its place (picked by
// default, its label one click away) or the domain itself, and why it cannot be added when it cannot.
import { ArrowRightIcon, CheckIcon, GlobeIcon, SparklesIcon, TriangleAlertIcon } from "lucide-react"
import { Link } from "react-router"
import { cn } from "cn"
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { LABELS, type Label, type Refusal, type Typed } from "@/lib/domain-name"

const NAME_MAX = 253
const CHOICE = "has-data-checked:border-primary has-data-checked:bg-primary/5 has-data-checked:ring-1 has-data-checked:ring-primary rounded-2xl! bg-card"

type FieldProps = { text: string; onText: (text: string) => void; onLeave: () => void; looksRight: boolean }

export function NameField({ text, onText, onLeave, looksRight }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="domain-name" className="text-sm font-semibold">
        Your domain
      </label>
      <div className="flex h-13.5 items-center gap-2.5 rounded-2xl border-[1.5px] border-input bg-card px-3.5 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-4 focus-within:ring-ring/16">
        <GlobeIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <input
          id="domain-name"
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          inputMode="url"
          maxLength={NAME_MAX}
          placeholder="example.com"
          aria-describedby="domain-name-said"
          className="min-w-0 flex-1 self-stretch bg-transparent font-mono text-[1.0625rem] font-medium outline-none placeholder:text-muted-foreground/55"
          value={text}
          onChange={(event) => onText(event.target.value)}
          onBlur={onLeave}
        />
        {looksRight ? (
          <span title="Looks right" className="grid size-6 place-items-center rounded-full bg-success/14 text-success">
            <CheckIcon className="size-3.5" />
          </span>
        ) : null}
      </div>
      <p id="domain-name-said" className="text-[0.78125rem] text-muted-foreground">
        The domain you own, or a subdomain of it. A link or an address works too.
      </p>
    </div>
  )
}

type PickProps = { typed: Typed; label: Label; keepApex: boolean; onLabel: (label: Label) => void; onKeepApex: (keep: boolean) => void }

/** For a registrable domain: a subdomain for agents, or the domain itself. */
export function NamePick({ typed, label, keepApex, onLabel, onKeepApex }: PickProps) {
  if (!typed.apex) {
    return (
      <p className="flex items-start gap-2.5 rounded-xl border border-success/28 bg-success/8 px-3 py-2.5 text-[0.8125rem] leading-relaxed">
        <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" />
        <span>
          <b className="font-mono font-semibold">{typed.name}</b> is a subdomain, so your mail at {typed.parent} stays where it is.
        </span>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2.5">
      <p className="flex items-center gap-1.5 text-[0.78125rem] font-semibold text-muted-foreground">
        <SparklesIcon className="size-3.5" /> {typed.name} is a main domain. Agents fit best on a subdomain.
      </p>
      <RadioGroup aria-label="Name to add" value={keepApex ? "apex" : "sub"} onValueChange={(next) => onKeepApex(next === "apex")} className="gap-2.5">
        <FieldLabel htmlFor="name-sub" className={CHOICE}>
          <Field orientation="horizontal" className="items-start gap-3 p-3.5!">
            <RadioGroupItem value="sub" id="name-sub" className="mt-0.5" />
            <FieldContent>
              <FieldTitle className="flex-wrap text-[0.9375rem]">
                <span className="font-mono wrap-anywhere">
                  {label}.{typed.name}
                </span>
                <span className="rounded-md bg-success/12 px-1.5 text-[0.6875rem] leading-5 font-semibold text-success">Recommended</span>
              </FieldTitle>
              <FieldDescription>Your mail at {typed.name} stays where it is.</FieldDescription>
              <div role="group" aria-label="Subdomain" className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-xs text-muted-foreground">Name it</span>
                {LABELS.map((one) => (
                  <button
                    key={one}
                    type="button"
                    aria-pressed={one === label}
                    onClick={() => onLabel(one)}
                    className={cn(
                      "h-6.5 rounded-full border bg-card px-2.5 font-mono text-[0.78125rem] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground",
                      one === label && "border-primary/45 bg-secondary text-primary"
                    )}
                  >
                    {one}
                  </button>
                ))}
              </div>
            </FieldContent>
          </Field>
        </FieldLabel>
        <FieldLabel htmlFor="name-apex" className={CHOICE}>
          <Field orientation="horizontal" className="items-start gap-3 p-3.5!">
            <RadioGroupItem value="apex" id="name-apex" className="mt-0.5" />
            <FieldContent>
              <FieldTitle className="font-mono text-[0.9375rem] wrap-anywhere">{typed.name}</FieldTitle>
              <FieldDescription>Every mail to {typed.name} would come to agent inboxes. Only for a domain that gets no mail yet.</FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
      </RadioGroup>
    </div>
  )
}

/** Why the name cannot be added; a link to the person's own domain of that name. */
export function NameRefused({ refusal }: { refusal: Refusal }) {
  return (
    <p role="alert" className="flex items-start gap-2.5 rounded-xl border border-destructive/28 bg-destructive/7 px-3 py-2.5 text-[0.8125rem] leading-relaxed">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      <span>
        {refusal.said}{" "}
        {refusal.id ? (
          <Link to={`/panel/domains/${refusal.id}`} className="text-link">
            Open it <ArrowRightIcon className="size-3.5" />
          </Link>
        ) : null}
      </span>
    </p>
  )
}
