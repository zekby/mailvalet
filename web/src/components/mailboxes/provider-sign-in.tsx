// Connecting a mailbox by signing in at its provider: the button that sends the person to the provider's consent page.
import { Button } from "@/components/ui/button"
import { Field, FieldDescription } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { saidOf } from "@/lib/api"
import { useMailSignIn } from "@/lib/queries"
import type { MailSignIn } from "../../../../src/panel/types.ts"

export const SIGN_IN_NAMES: Record<MailSignIn, string> = { google: "Google", microsoft: "Microsoft" }

/** The provider of `chosen` when this copy connects mailboxes by signing in there. */
export const signInAt = (chosen: string | null, on: readonly MailSignIn[]): MailSignIn | null => on.find((one) => one === chosen) ?? null

/** `mailboxId`: the mailbox this sign-in connects again, kept with its grants whatever way it signed in before. */
export function ProviderSignIn({ provider, address, mailboxId, disabled }: { provider: MailSignIn; address: string; mailboxId: string | null; disabled: boolean }) {
  const signIn = useMailSignIn()
  const name = SIGN_IN_NAMES[provider]
  const start = () =>
    signIn.mutate({ provider, body: { address: address.trim(), ...(mailboxId ? { mailboxId } : {}) } }, { onError: (error) => toast.add({ type: "error", title: "Not connected", description: saidOf(error) }) })
  return (
    <Field>
      <Button type="button" size="lg" disabled={disabled || signIn.isPending} onClick={start}>
        {signIn.isPending ? <Spinner data-icon="inline-start" /> : null}
        Continue with {name}
      </Button>
      <FieldDescription>Mailvalet keeps a sealed access token, never your {name} password. You can take access back at {name} at any time.</FieldDescription>
    </Field>
  )
}
