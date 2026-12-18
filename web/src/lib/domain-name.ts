// What the Add domain page makes of what was typed: the name the Worker would take (src/domains/names.ts), whether it is a
// registrable domain itself, and the subdomain for agents to add in its place.
import { apexOf, domainName, underShared } from "../../../src/domains/names.ts"
import type { Domains } from "../../../src/panel/types.ts"

/** Labels offered for a subdomain of a registrable domain; the first is the one the Worker suggests (src/domains/conflict.ts). */
export const LABELS = ["agents", "ai", "inbox"] as const
export type Label = (typeof LABELS)[number]

/** `apex`: the name is a registrable domain itself, so its own mail may already go somewhere. `parent`: that registrable domain. */
export type Typed = { name: string; apex: boolean; parent: string }

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//
const PERSON = /^[^@/]*@/
const AFTER_HOST = /[/?#:\s]/

/** A link, an address or a bare name as the domain it names: no scheme, person, path, port or www. Null when it names none. */
export function typedDomain(text: string): Typed | null {
  const host = text.trim().toLowerCase().replace(SCHEME, "").replace(PERSON, "").split(AFTER_HOST)[0] ?? ""
  const name = domainName(host.replace(/^www\./, "").replace(/\.+$/, ""))
  if (!name) return null
  const parent = apexOf(name) ?? name
  return { name, apex: parent === name, parent }
}

/** What would be added: the subdomain for an apex unless the person keeps the apex, else the name itself. Null when it is too long. */
export function nameToAdd(typed: Typed, label: Label, keepApex: boolean): string | null {
  return typed.apex && !keepApex ? domainName(`${label}.${typed.name}`) : typed.name
}

/** Why `name` cannot be added, before asking the Worker; `id`: the person's own domain of that name. */
export type Refusal = { said: string; id?: string }

export function refusalOf(name: string, list: Pick<Domains, "rows" | "shared" | "limits" | "provisioning">): Refusal | null {
  if (!list.provisioning) return { said: "This copy of Mailvalet takes no new domains now." }
  if (underShared(list.shared, name)) return { said: `${name} is on a shared domain. Make inboxes there in Agent inboxes, with no setup.` }
  const own = list.rows.find((row) => row.name === name)
  if (own) return { said: `You added ${name} already.`, id: own.id }
  if (list.rows.length >= list.limits.domains) return { said: `You have added ${list.limits.domains} domains, the most one person can.` }
  return null
}
