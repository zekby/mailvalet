// A test mail for a domain's sending, on its page: one mail through the saved carrier to the person's own address, and how it went.
import { MailIcon, SendIcon } from "lucide-react"
import { ToneAlert } from "@/components/domains/marks"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { saidOf } from "@/lib/api"
import { useTestSending } from "@/lib/domain-queries"
import { CARRIER, draftOnly } from "@/lib/domain-words"
import type { DomainView } from "../../../../src/panel/types.ts"

export function TestMail({ view, email }: { view: DomainView; email: string | undefined }) {
  const test = useTestSending()
  const testable = view.ownership === "verified" && view.sending !== "suspended" && !draftOnly(view)
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-muted-foreground/40 px-4 py-3.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-paper text-primary">
          <MailIcon className="size-4.5" />
        </span>
        <div className="min-w-0 flex-[1_1_14rem]">
          <p className="text-sm font-semibold">Send a test email</p>
          <p className="text-[0.8125rem] text-muted-foreground wrap-anywhere">
            {testable ? `Sends one mail through ${CARRIER[view.carrier].label} to ${email ?? "your own address"}.` : "Verify the domain and save how it sends, then try it."}
          </p>
        </div>
        <Button size="sm" variant="outline" disabled={!testable || test.isPending} onClick={() => test.mutate(view.id)}>
          {test.isPending ? <Spinner data-icon="inline-start" /> : <SendIcon data-icon="inline-start" />}
          Send test email
        </Button>
      </div>
      {test.isError ? (
        <ToneAlert tone="bad" title="Test mail did not go out">
          {saidOf(test.error)}
        </ToneAlert>
      ) : test.isSuccess ? (
        <ToneAlert tone="ok" title="Test mail sent">
          {email ? `Look for it at ${email}.` : null}
        </ToneAlert>
      ) : null}
    </>
  )
}
