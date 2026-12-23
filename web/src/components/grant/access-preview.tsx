import { CalendarClockIcon, FolderIcon, KeyRoundIcon, MailPlusIcon, MoveIcon, SendIcon, ShieldCheckIcon } from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { partsOf } from "@/lib/grant"
import { LEVEL_COPY } from "@/lib/levels"
import { many } from "@/lib/numbers"
import { when } from "@/lib/time"
import type { GrantBody, MailboxShape, Rules } from "../../../../src/panel/types.ts"

export function recipients(send: Rules["send"]) {
  const list = send?.to?.join(", ")
  if (send?.replyOnly) return list
    ? "Only replies to participants matching " + list
    : "Only replies to participants in email the agent can read"
  return list ? "Only to " + list : "To any recipient"
}

function Row({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 wrap-anywhere">{children}</div>
    </li>
  )
}

function scope(rules: Rules, shape?: MailboxShape) {
  const folders = rules.folders
  const parts = [!folders ? "All folders except Trash and Junk"
    : shape ? folders.map((id) => shape.folders.find((folder) => folder.id === id)?.name ?? "Unavailable folder").join(", ")
    : many(folders.length, "selected folder")]
  if (rules.days) parts.push("last " + many(rules.days, "day"))
  if (rules.from) parts.push("verified senders matching " + rules.from.join(", "))
  if (rules.to) parts.push("addressed to " + rules.to.join(", "))
  return parts.join(" · ")
}

export function AccessPreview({ grant, shape, limit }: { grant: GrantBody | null; shape?: MailboxShape; limit: number }) {
  if (!grant) return <p className="text-sm text-muted-foreground">This agent can’t read, draft or send email in this mailbox.</p>
  const { level, rules, expiresAt } = grant
  const parts = partsOf(level)
  const allowed = [rules.trash && "Trash", rules.junk && "Junk"].filter(Boolean)
  const copy = LEVEL_COPY[level]
  const outreach = rules.send?.outreachPerDay
  return (
    <ul className="space-y-3.5 text-sm leading-relaxed">
      <Row icon={copy.icon}>
        <strong className="font-semibold">{copy.title}</strong>
        <p className="text-muted-foreground">{parts.send ? "Includes reading, organizing and drafting." : level === "read" ? "Search and read email." : copy.says}</p>
      </Row>
      <Row icon={FolderIcon}>{scope(rules, shape)}</Row>
      {parts.codes && <Row icon={rules.codes ? KeyRoundIcon : ShieldCheckIcon}>
        {rules.codes ? "Includes sign-in codes, password resets and security alerts." : "Sign-in codes, password resets and security alerts stay hidden."}
      </Row>}
      {parts.trash && <Row icon={MoveIcon}>{allowed.length ? "Can move messages to " + allowed.join(" and ") + "." : "Can’t move messages to Trash or Junk."}</Row>}
      {parts.send && <>
        <Row icon={SendIcon}>
          {recipients(rules.send)}.
          {rules.send?.from && <p>From {rules.send.from.join(", ")}.</p>}
        </Row>
        <Row icon={MailPlusIcon}>
          Up to {many(rules.send?.perDay || limit, "email")} per 24 hours.
          {outreach === 0 ? <p>No outreach: only answers.</p> : outreach ? <p>Outreach to up to {many(outreach, "person", "people")} per 24 hours.</p> : null}
        </Row>
      </>}
      <Row icon={CalendarClockIcon}>{expiresAt ? "Expires " + when(expiresAt) : "Until you revoke access"}</Row>
    </ul>
  )
}
