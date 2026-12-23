import type { Level, Rules } from "../../../src/panel/types.ts"
import { partsOf } from "./grant.ts"
import { many } from "./numbers.ts"
import { few } from "./words.ts"

/** A grant's rules in one line, for a row of a table: "2 folders, last 90 days, replies only". The editor says them in full. */
export function rulesLine(level: Level, rules: Rules): string {
  const said = [rules.folders ? many(rules.folders.length, "folder") : "All except Trash and Junk"]
  if (rules.from) said.push(`from ${few(rules.from, 1)}`)
  if (rules.to) said.push(`sent to ${few(rules.to, 1)}`)
  if (rules.days) said.push(`last ${many(rules.days, "day")}`)
  if (rules.codes) said.push("includes codes")
  if (partsOf(level).send) {
    const send = rules.send ?? {}
    if (send.to) said.push(`recipients matching ${few(send.to, 1)}`)
    if (send.replyOnly) said.push("replies only")
    if (send.perDay) said.push(`${many(send.perDay, "mail")} a day`)
    if (send.outreachPerDay === 0) said.push("no outreach")
    else if (send.outreachPerDay) said.push(`outreach to ${many(send.outreachPerDay, "person", "people")} a day`)
  }
  return said.join(", ")
}
