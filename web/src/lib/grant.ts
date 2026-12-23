// The grant editor's values, and the one way they become a GrantBody: built, then checked by the same RULES schema the Worker
// checks (src/grants/rules.ts), so the panel never saves what the Worker would refuse or read another way.
import type { DeepKeys, DeepValue } from "@tanstack/react-form"
import type * as z from "zod"
import { allows, RULES, sendGate } from "../../../src/grants/rules.ts"
import type { GrantBody, GrantView, Rules, Seconds } from "../../../src/panel/types.ts"
import type { Choice } from "./levels.ts"
import { nowSeconds } from "./time.ts"

/** A rule that is either off ("anyone", "every folder") or narrowed to a list the person keeps while they switch. */
export type Narrow<T> = { only: boolean; list: T[] }
type Count = { only: boolean; count: string }

/** A field's name is its path in the rules, so a problem RULES finds lands on the field it is about. */
export type Draft = {
  level: Choice
  folders: Narrow<string>
  from: Narrow<string>
  to: Narrow<string>
  days: Count
  codes: boolean
  trash: boolean
  junk: boolean
  send: { to: Narrow<string>; replyOnly: boolean; from: Narrow<string>; perDay: Count; outreachPerDay: Count }
  expiresAt: Seconds | null
}

export type Field = DeepKeys<Draft>
export type SetDraft = <K extends Field>(key: K, value: DeepValue<Draft, K>) => void
/** Words for what stops a save, by field. */
export type Problems = Partial<Record<Field, string>>

const narrow = <T>(list: T[] | undefined): Narrow<T> => ({ only: list !== undefined, list: list ?? [] })
const count = (value: number | undefined, fallback: string): Count => ({ only: value !== undefined, count: value?.toString() ?? fallback })

export function draftOf(grant: GrantView | null): Draft {
  const rules: Rules = grant?.rules ?? {}
  return {
    level: grant?.level ?? "none",
    folders: narrow(rules.folders),
    from: narrow(rules.from),
    to: narrow(rules.to),
    days: count(rules.days, "30"),
    codes: rules.codes ?? false,
    trash: rules.trash ?? false,
    junk: rules.junk ?? false,
    send: { to: narrow(rules.send?.to), replyOnly: rules.send?.replyOnly ?? false, from: narrow(rules.send?.from), perDay: count(rules.send?.perDay, ""), outreachPerDay: count(rules.send?.outreachPerDay, "") },
    expiresAt: grant?.expiresAt ?? null,
  }
}

/** What each part of the editor applies to at a level. A part that does not apply is not saved: what the person sees is what is kept. */
export function partsOf(level: Choice) {
  if (level === "none") return { view: false, codes: false, trash: false, send: false, asks: false }
  return {
    view: true,
    codes: level !== "codes" && allows(level, {}, "read"),
    trash: allows(level, {}, "organize"),
    send: allows(level, {}, "send"),
    asks: allows(level, {}, "send") && sendGate(level) === "ask",
  }
}

const listOf = (rule: Narrow<string>): string[] | undefined => (rule.only ? rule.list : undefined)
/** An empty field is no number: 0 is a choice of its own. */
const countOf = (rule: Count): number | undefined => (rule.only ? (rule.count.trim() === "" ? NaN : Number(rule.count)) : undefined)
/** `value`, left out when unset or false: the Worker keeps no rule for a choice that is off. */
const kept = <T extends object>(rules: T): T => Object.fromEntries(Object.entries(rules).filter(([, value]) => value !== undefined && value !== false)) as T

/** The rules the editor shows now, before any check: the summary reads these while the person types. */
export function rulesFrom(draft: Draft): Rules {
  const parts = partsOf(draft.level)
  if (!parts.view) return {}
  const send = parts.send ? kept({ to: listOf(draft.send.to), replyOnly: draft.send.replyOnly, from: listOf(draft.send.from), perDay: countOf(draft.send.perDay), outreachPerDay: countOf(draft.send.outreachPerDay) }) : {}
  return kept({
    folders: listOf(draft.folders),
    from: listOf(draft.from),
    to: listOf(draft.to),
    days: countOf(draft.days),
    codes: parts.codes && draft.codes,
    trash: parts.trash && draft.trash,
    junk: parts.trash && draft.junk,
    send: Object.keys(send).length > 0 ? send : undefined,
  })
}

const isCount = (field: string) => field === "days" || field === "send.perDay" || field === "send.outreachPerDay"

/** Words for a schema refusal, by the field it is about. */
function sayFor(field: string, issue: z.core.$ZodRawIssue): string | undefined {
  if (issue.code === "too_small" && isCount(field)) return `Give a whole number, at least ${field === "send.outreachPerDay" ? 0 : 1}.`
  if (issue.code === "too_big" && field === "days") return "At most 3650 days (10 years)."
  if (issue.code === "too_big" && field === "send.perDay") return "At most 500 mails a day."
  if (issue.code === "too_big" && field === "send.outreachPerDay") return "At most 500 people a day."
  if (issue.code === "invalid_type" && isCount(field)) return "Give a whole number."
  if (issue.code === "too_small") return field === "folders" || field === "send.from" ? "Pick at least one, or choose all." : "Add at least one, or choose anyone."
  if (issue.code === "too_big") return "At most 50."
  return undefined
}

/** The rules' field an issue path is about: `send` holds its own. */
const fieldOf = (path: PropertyKey[]): string => path.slice(0, path[0] === "send" ? 2 : 1).join(".")

/** What stops a save, on the field it is about; none when the grant can be saved. */
export function problemsOf(draft: Draft, now: Seconds = nowSeconds()): Problems {
  const problems: Record<string, string> = {}
  if (draft.level === "none") return problems
  const checked = RULES.safeParse(rulesFrom(draft), { error: (issue) => sayFor(fieldOf(issue.path ?? []), issue) })
  for (const issue of checked.error?.issues ?? []) problems[fieldOf(issue.path)] ??= issue.message
  if (draft.expiresAt !== null && draft.expiresAt <= now) problems.expiresAt = "This time has passed. Pick a later one."
  return problems
}

/** The grant to save: null takes access away. */
export type GrantChoice = GrantBody | null

/** The grant the editor saves. Only called once problemsOf finds none. */
export const grantOf = (draft: Draft): GrantChoice => (draft.level === "none" ? null : { level: draft.level, rules: RULES.parse(rulesFrom(draft)), expiresAt: draft.expiresAt })

/** A send level that reaches anyone with no yes in between: the editor asks once more before it saves this. */
export const sendsFreely = (grant: GrantBody | null): boolean => grant?.level === "full" && !grant.rules.send?.to && !grant.rules.send?.replyOnly
