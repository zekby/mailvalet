// Times in the contract are seconds since 1970 (Seconds in src/panel/types.ts).
import { format, formatDistanceToNowStrict, isSameYear, isToday, isYesterday, parseISO } from "date-fns"
import type { Seconds } from "../../../src/panel/types.ts"

export const DAY_SECONDS = 86_400

export const nowSeconds = (): Seconds => Math.floor(Date.now() / 1000)
export const dateOf = (seconds: Seconds): Date => new Date(seconds * 1000)
export const secondsOf = (date: Date): Seconds => Math.floor(date.getTime() / 1000)

/** An agent that called within this long is shown as at work now. */
const LIVE_SECONDS = 300
export const isLive = (lastCallAt: Seconds | null): boolean => lastCallAt !== null && nowSeconds() - lastCallAt < LIVE_SECONDS

/** "3 minutes ago", "in 6 days". */
export const relative = (seconds: Seconds): string => formatDistanceToNowStrict(dateOf(seconds), { addSuffix: true })

/** "3 hours", "6 days": how long it has been. */
export const since = (seconds: Seconds): string => formatDistanceToNowStrict(dateOf(seconds))

/** This browser's time zone: the panel counts calls by its days. */
export const clockZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** When the daily limit starts again: the next UTC midnight. */
export const limitResetsAt = (): Seconds => (Math.floor(nowSeconds() / DAY_SECONDS) + 1) * DAY_SECONDS

/** A day of the contract ("2026-12-17") as "Dec 17". */
export const shortDay = (day: string): string => format(parseISO(day), "MMM d")
/** The same day as "Thursday, Dec 17". */
export const longDay = (day: string): string => format(parseISO(day), "EEEE, MMM d")

/** "Dec 22, 15:30", with the year when it is not this one. */
export function when(seconds: Seconds): string {
  const date = dateOf(seconds)
  return format(date, isSameYear(date, new Date()) ? "MMM d, HH:mm" : "MMM d yyyy, HH:mm")
}

export const clock = (seconds: Seconds): string => format(dateOf(seconds), "HH:mm")

/** The day of a time on this clock, as the contract writes a day: "2026-12-17". */
export const dayKey = (seconds: Seconds): string => format(dateOf(seconds), "yyyy-MM-dd")

/** A day heading of the activity list. */
export function dayOf(seconds: Seconds): string {
  const date = dateOf(seconds)
  if (isToday(date)) return "Today"
  if (isYesterday(date)) return "Yesterday"
  return format(date, isSameYear(date, new Date()) ? "EEEE, MMMM d" : "MMMM d, yyyy")
}
