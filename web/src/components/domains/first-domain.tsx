// The Domains page before any domain is added: what one gives agents, the three steps on one page, and the way in.
import { PlusIcon } from "lucide-react"
import { Link } from "react-router"
import { Airmail, Postmark, StepNumber } from "@/components/domains/marks"
import { Button } from "@/components/ui/button"
import { count } from "@/lib/numbers"

export type Step = { title: string; said: React.ReactNode }

/** Numbered steps joined by a dashed line; the first is `now` when `first` is set. */
export function StepList({ steps, first }: { steps: readonly Step[]; first?: boolean }) {
  return (
    <ol className="flex flex-col gap-5">
      {steps.map((step, index) => (
        <li
          key={step.title}
          className="relative flex gap-3 text-[0.84375rem] [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:top-8.5 [&:not(:last-child)]:before:-bottom-4 [&:not(:last-child)]:before:left-3.5 [&:not(:last-child)]:before:border-l [&:not(:last-child)]:before:border-dashed [&:not(:last-child)]:before:border-muted-foreground/45"
        >
          <StepNumber n={index + 1} now={first && index === 0} />
          <div className="min-w-0">
            <p className="mt-0.5 text-[0.90625rem] font-semibold">{step.title}</p>
            <p className="mt-0.5 leading-normal text-muted-foreground">{step.said}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

export function FirstDomain({ provisioning, max }: { provisioning: boolean; max: number }) {
  return (
    <div className="mx-auto mt-2 grid w-full max-w-[61rem] items-center gap-7 md:grid-cols-2 md:gap-11">
      <div className="flex flex-col items-center text-center">
        <img src="/postal.webp" alt="" className="postal-art -mt-2.5 -mb-1.5 size-49 object-right" />
        <h1 className="mt-2.5 max-w-[16ch] text-[1.875rem] leading-[1.06] font-semibold tracking-[-0.04em] sm:text-[2.375rem]">
          Give agents an address on your own domain
        </h1>
        <p className="mt-3 max-w-[38ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
          {provisioning
            ? "Use a subdomain such as agents.example.com, so your own mail stays where it is. You get the DNS records to add, and mail can come in free through your own Cloudflare or Resend."
            : "This copy of Mailvalet takes no new domains now."}
        </p>
        {provisioning ? (
          <div className="mt-5 flex flex-col items-center gap-2.5">
            <Button size="lg" render={<Link to="/panel/domains/new" />} nativeButton={false}>
              <PlusIcon data-icon="inline-start" /> Add a domain
            </Button>
            <p className="text-[0.8125rem] text-muted-foreground">Up to {count(max)} domains, each checked again every day.</p>
          </div>
        ) : null}
      </div>
      <div className="relative isolate overflow-hidden rounded-[1.375rem] border bg-card">
        <Airmail />
        <Postmark className="top-5 right-3 w-29 rotate-12 opacity-50" />
        <div className="px-5 pt-5.5 pb-6 sm:px-7 sm:pt-7 sm:pb-7.5">
          <p className="mb-6 text-[0.78125rem] font-semibold text-muted-foreground sm:mb-8">Three steps, one page</p>
          <StepList
            first
            steps={[
              { title: "Name it", said: "A subdomain such as agents.example.com keeps your own mail where it is." },
              { title: "Prove it's yours", said: "One TXT record at your DNS host, often in one click." },
              { title: "Bring mail in, choose how it sends", said: "Free through your own Cloudflare or Resend. Send with your SMTP server or Resend, or read and draft only." },
            ]}
          />
        </div>
      </div>
    </div>
  )
}
