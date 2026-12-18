// The marks of the mail providers people connect most, found by the host of the mail server a mailbox is connected to.
import microsoft from "@lobehub/icons-static-svg/icons/microsoft-color.svg?raw"
import { siGmail, siIcloud, type SimpleIcon } from "simple-icons"
import { providerOfHost } from "../../../src/mailboxes/providers.ts"
import type { MailProvider } from "../../../src/panel/types.ts"

const drawn = (icon: SimpleIcon): string => `<svg viewBox="0 0 24 24"><path fill="#${icon.hex}" d="${icon.path}"/></svg>`

/** SVG markup by provider. */
const MARKS: Partial<Record<MailProvider, string>> = {
  google: drawn(siGmail),
  apple: drawn(siIcloud),
  microsoft,
}

/** `server`: a host, with its port when the mailbox names one. */
export function mailMarkOf(server: string): string | undefined {
  const provider = providerOfHost(server)
  return provider ? MARKS[provider] : undefined
}
