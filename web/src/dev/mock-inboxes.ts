// Agent inboxes for `bun run dev:mock` (mock.ts), on the made-up domains of mock-domain-data.ts: an active one, a paused one, one
// on the shared domain, and one whose domain lapsed. What each holds is read from its domain each time, as the Worker does.
import type { InboxBody, InboxRow, Inboxes, NewInboxBody } from "../../../src/panel/types.ts"
import { reachedLately } from "./mock-activity.ts"
import { DAY, limits, mailboxes, now } from "./mock-data.ts"
import { holdOf, inboxDomains } from "./mock-domain-data.ts"
import { empty, gone, json, refuse } from "./mock-http.ts"

type MockInbox = Omit<InboxRow, "hold" | "outreach" | "reached"> & { paused: boolean }

const home = { id: "mb_home", address: "sam@rivers.family" }
const work = { id: "mb_work", address: "sam@northwind.studio" }
const inboxes: MockInbox[] = [
  { id: "ib_1", address: "billing-bot@agents.rivers.family", landing: home, problem: null, accept: { verified: true, from: ["*@utility.example", "billing@power.example", "*@water.example"] }, agents: 1, taken: 4, turnedAway: 2, createdAt: now() - 3 * DAY, paused: false },
  { id: "ib_2", address: "receipts@agents.rivers.family", landing: work, problem: null, accept: { verified: true, perHour: 20 }, agents: 2, taken: 11, turnedAway: 0, createdAt: now() - 9 * DAY, paused: true },
  { id: "ib_3", address: "helper-sam@mailvalet.example", landing: home, problem: null, accept: { verified: true }, agents: 1, taken: 1, turnedAway: 3, createdAt: now() - DAY, paused: false },
  { id: "ib_4", address: "launch@old-project.dev", landing: { id: "mb_old", address: "sam.rivers@oldmail.net" }, problem: "reconnect", accept: { verified: false }, agents: 0, taken: 0, turnedAway: 0, createdAt: now() - 100 * DAY, paused: false },
]

const NO_LANDING = "Pick one of your connected mailboxes for its mail to land in."
const landingOf = (id: string) => mailboxes.find((box) => box.id === id && box.problem === null)
const onDomain = (address: string, name: string) => address.endsWith(`@${name}`)

/** How many inboxes are on a domain, for its row. */
export const inboxesOn = (name: string): number => inboxes.filter((one) => onDomain(one.address, name)).length

/** A removed domain takes its inboxes with it. */
export function dropInboxesOn(name: string) {
  const kept = inboxes.filter((one) => !onDomain(one.address, name))
  inboxes.splice(0, inboxes.length, ...kept)
}

/** The agent inbox routes of the panel API, over the made-up list. */
export function inboxAnswer(method: string, path: string, body: unknown): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/inboxes") {
    const rows: InboxRow[] = inboxes.map(({ paused, ...row }) => ({ ...row, outreach: limits.get(row.id) ?? {}, reached: reachedLately(row.id), hold: holdOf(row.address, paused) }))
    return json({ rows, domains: inboxDomains(), landings: mailboxes.map((box) => ({ id: box.id, name: box.address })), max: 50, sends: true } satisfies Inboxes)
  }
  if (method === "POST" && path === "/inboxes") {
    const sent = body as NewInboxBody
    const landing = landingOf(sent.landing)
    if (!inboxDomains().some((name) => onDomain(sent.address, name))) return refuse("not_your_domain", "Make it on one of your verified domains or a shared one.", 422)
    if (!landing) return refuse("no_landing", NO_LANDING, 422)
    if (inboxes.some((one) => one.address === sent.address)) return refuse("taken", "That address is already an agent inbox.", 422)
    const id = `ib_${crypto.randomUUID().slice(0, 8)}`
    inboxes.push({ id, address: sent.address, landing: { id: landing.id, address: landing.address }, problem: null, accept: sent.accept ?? { verified: true }, agents: 0, taken: 0, turnedAway: 0, createdAt: now(), paused: false })
    return json({ id })
  }
  if ((match = path.match(/^\/inboxes\/([^/]+)$/))) {
    const index = inboxes.findIndex((one) => one.id === match![1])
    const inbox = inboxes[index]
    if (!inbox) return gone()
    if (method === "PATCH") {
      const patch = body as InboxBody
      if (patch.landing !== undefined) {
        const landing = landingOf(patch.landing)
        if (!landing) return refuse("no_landing", NO_LANDING, 422)
        inbox.landing = { id: landing.id, address: landing.address }
        inbox.problem = null
      }
      if (patch.accept !== undefined) inbox.accept = patch.accept
      if (patch.paused !== undefined) inbox.paused = patch.paused
    }
    if (method === "DELETE") inboxes.splice(index, 1)
    return empty()
  }
  return null
}
