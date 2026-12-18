// Counts as the panel writes them.

const FULL = new Intl.NumberFormat("en-US")
const SHORT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
const SHARE = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 })

const SHORT_FROM = 10_000

/** In full under ten thousand ("9,870"), short from there ("48.2K", "1.3M"). */
export const count = (n: number): string => (Math.abs(n) < SHORT_FROM ? FULL.format(n) : SHORT.format(n))

/** A count with its noun: "1 send", "3 sends", "2 mailboxes". */
export const many = (n: number, one: string, more = `${one}s`): string => `${count(n)} ${n === 1 ? one : more}`

/** `part` of `whole` as "98.1%"; "0%" of nothing. */
export const share = (part: number, whole: number): string => SHARE.format(whole > 0 ? part / whole : 0)
