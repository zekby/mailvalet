// Where each mail provider makes an app password, or why it takes none. Who hosts an address: src/mailboxes/providers.ts.
import { useEffect, useState } from "react"
import { providerOfHost } from "../../../src/mailboxes/providers.ts"
import type { MailProvider } from "../../../src/panel/types.ts"
import { useMailProvider } from "./queries.ts"

/** `url`: the page that makes the password; null when the provider gives none. `said`: what to do there, or why it cannot connect. */
export type AppPasswordHelp = { service: string; url: string | null; said: string }

/** Pages and rules: each provider's own help, read on 2026-12-17. */
export const APP_PASSWORD_HELP: Record<MailProvider, AppPasswordHelp> = {
  google: { service: "Google", url: "https://myaccount.google.com/apppasswords", said: "2-Step Verification must be on first. On a work account, its admin may have turned app passwords off." },
  apple: { service: "Apple", url: "https://account.apple.com", said: "Open Sign-In and Security, then App-Specific Passwords." },
  yahoo: { service: "Yahoo", url: "https://login.yahoo.com/account/security", said: "Choose to make an app password there." },
  fastmail: { service: "Fastmail", url: "https://app.fastmail.com/settings/security", said: "Open Manage app passwords and access." },
  microsoft: { service: "Microsoft", url: null, said: "Mailboxes at Microsoft sign in only through Microsoft and take no app password, so they cannot be connected." },
  proton: { service: "Proton", url: null, said: "Proton mailboxes open only in Proton's own apps and take no app password, so they cannot be connected." },
}

/** The domain of an address, or null while it is not one yet. */
export function domainOf(address: string): string | null {
  const at = address.lastIndexOf("@")
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
  return at > 0 && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(domain) ? domain : null
}

/** How long typing rests before the Worker is asked who hosts the domain. */
const TYPING_REST_MS = 600

/** Who hosts the address's mail: known at once for a provider's own domain, else asked of the Worker once typing rests. */
export function useProviderOf(address: string) {
  const domain = domainOf(address)
  const own = domain ? providerOfHost(domain) : null
  const [rested, setRested] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setRested(domain), TYPING_REST_MS)
    return () => clearTimeout(timer)
  }, [domain])
  const asked = own === null && domain !== null && rested === domain
  const found = useMailProvider(domain ?? "", asked)
  return {
    provider: own ?? (asked ? (found.data?.provider ?? null) : null),
    checking: domain !== null && !own && (!asked || found.isLoading),
  }
}
