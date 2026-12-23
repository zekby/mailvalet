// The words for what Mailvalet kept from agents (src/core/shield.ts): each kind's name, and how one call of the record says it.
import type { ShieldGroup, ShieldKind } from "../../../src/panel/types.ts"

/** Each kind as a list names it. */
export const SHIELD_LABELS = {
  codes: "Sign-in emails",
  own: "Mailvalet emails",
  unverified: "Unverified senders",
  hidden: "Hidden text",
  invisible: "Invisible characters",
  bidi: "Text direction tricks",
  tags: "Hidden tag characters",
  picture: "Pictures in drafts",
  paused: "While paused",
  no_mailbox: "Mailbox not shared",
  level: "Above access level",
  mail: "Hidden email asked for",
  folder: "Closed folder",
  trash_junk: "Move to Trash or Junk",
  send_from: "Sender address",
  send_reply: "Replies only",
  send_to: "Recipients",
  send_cap: "Daily send limit",
  outreach_people: "Outreach: people per email",
  outreach_links: "Outreach: links",
  outreach_repeat: "Outreach: written to recently",
  outreach_cap: "Outreach limit",
  manager: "Manager permission",
} as const satisfies Record<ShieldKind, string>

/** After a count, in one row of the record: one, more. A refusal says why in the row's own note. */
export const SHIELD_ROW: Partial<Record<ShieldKind, readonly [string, string]>> = {
  codes: ["sign-in email kept back", "sign-in emails kept back"],
  own: ["Mailvalet email kept back", "Mailvalet emails kept back"],
  unverified: ["unverified sender kept back", "unverified senders kept back"],
  hidden: ["email with hidden text left out", "emails with hidden text left out"],
  invisible: ["email with invisible characters cleaned", "emails with invisible characters cleaned"],
  bidi: ["email with direction marks cleaned", "emails with direction marks cleaned"],
  tags: ["email with tag characters cleaned", "emails with tag characters cleaned"],
  picture: ["draft picture kept as text", "draft pictures kept as text"],
}

/** The groups in the order the Overview shows them, and what each one's counts count. */
export const SHIELD_GROUPS: readonly { group: ShieldGroup; title: string; unit: string }[] = [
  { group: "kept", title: "Kept back", unit: "Times an agent met an email it may not see" },
  { group: "cleaned", title: "Taken out", unit: "Emails, files and drafts cleaned" },
  { group: "refused", title: "Refused", unit: "Calls stopped" },
]
