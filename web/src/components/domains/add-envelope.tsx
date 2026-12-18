// Beside the name on the Add domain page: an airmail envelope with the addresses agents could get on it, and what its page asks next.
import { ArrowRightIcon, BotIcon } from "lucide-react"
import { cn } from "cn"
import { StepList } from "@/components/domains/first-domain"
import { Airmail, Postmark } from "@/components/domains/marks"

const EXAMPLE = "agents.example.com"
const LOCALS = ["support", "billing", "research"] as const

/** `name`: what would be added; null until the typed text names a domain. */
export function Envelope({ name }: { name: string | null }) {
  const shown = name ?? EXAMPLE
  return (
    // The page's own background under the art: a sticky column paints its own group, and the art blends only with what is in it, so the turned art stays inside it.
    <div className="relative bg-background pt-10">
      <img src="/postal.webp" alt="" className="postal-art absolute top-1.5 right-1.5 z-10 size-31 -rotate-4" />
      <div className="envelope rounded-[1.25rem] p-1.5 shadow-[0_18px_40px_-26px_rgb(19_36_66/0.5)]">
        <div className="relative isolate flex flex-col gap-3 overflow-hidden rounded-[0.9375rem] bg-card px-4.5 pt-4.5 pb-4">
          <Postmark className="-right-7.5 -bottom-6.5 w-37.5 rotate-10 opacity-15" />
          <p className="text-[0.6875rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase">To</p>
          <ul className="flex flex-col gap-1.5">
            {LOCALS.map((local) => (
              <li key={local} className="flex min-w-0 items-center gap-2.5 rounded-[0.625rem] bg-paper/65 px-2.5 py-2">
                <span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-card text-primary ring-1 ring-border">
                  <BotIcon className="size-3.5" />
                </span>
                <code className={cn("min-w-0 truncate font-mono text-[0.78125rem]", !name && "opacity-45")}>
                  {local}@<b className="font-semibold text-primary">{shown}</b>
                </code>
              </li>
            ))}
          </ul>
          <p className="text-[0.8125rem] text-muted-foreground">{name ? "You name each agent inbox later, in Agent inboxes." : "Type a domain to see its addresses."}</p>
        </div>
      </div>
    </div>
  )
}

export function NextSteps({ name }: { name: string | null }) {
  return (
    <div className="relative overflow-hidden rounded-[1.25rem] border bg-card">
      <Airmail />
      <div className="flex flex-col gap-4 p-4.5">
        <p className="flex items-center gap-1.5 text-[0.78125rem] font-semibold text-muted-foreground">
          <ArrowRightIcon className="size-3.5" /> Next, all on one page
        </p>
        <StepList
          steps={[
            {
              title: "Prove it's yours",
              said: (
                <>
                  One TXT record at <code className="rounded-[5px] bg-muted px-1 font-mono text-xs break-all text-foreground">_mailvalet.{name ?? EXAMPLE}</code>
                </>
              ),
            },
            { title: "Bring its mail in", said: "Free through your own Cloudflare or Resend." },
            { title: "Choose how it sends", said: "Your SMTP server or Resend, or read and draft only." },
          ]}
        />
        <p className="text-[0.8125rem] text-muted-foreground">You can leave and come back. The TXT value waits 3 days.</p>
      </div>
    </div>
  )
}
