// Agent inboxes for `bun run dev:mock` (mock.ts).
import type { InboxBody, InboxRow, Inboxes, NewInboxBody } from "../../../src/panel/types.ts"
import { mailboxes, now } from "./mock-data.ts"
import { empty, gone, json, refuse } from "./mock-http.ts"

const inboxes: InboxRow[] = [
  { id: "ib_1", address: "billing-bot@agents.rivers.family", landing: { id: "mb_1", address: "sam@rivers.family" }, problem: null, accept: { verified: true, from: ["*@utility.example"] }, agents: 1, taken: 4, turnedAway: 2, createdAt: now() - 86_400 * 3 },
]

/** The agent inbox routes of the panel API, over a made-up list. */
export function inboxAnswer(method: string, path: string, body: unknown): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/inboxes") {
    return json({ rows: inboxes, domains: ["agents.rivers.family"], landings: mailboxes.map((box) => ({ id: box.id, name: box.address })), max: 50, sends: false } satisfies Inboxes)
  }
  if (method === "POST" && path === "/inboxes") {
    const sent = body as NewInboxBody
    const landing = mailboxes.find((box) => box.id === sent.landing)
    if (!landing) return refuse("no_landing", "Pick one of your connected mailboxes for its mail to land in.", 422)
    if (inboxes.some((one) => one.address === sent.address)) return refuse("taken", "That address is already an agent inbox.", 422)
    const id = `ib_${inboxes.length + 1}`
    inboxes.push({ id, address: sent.address, landing: { id: landing.id, address: landing.address }, problem: null, accept: sent.accept ?? { verified: true }, agents: 0, taken: 0, turnedAway: 0, createdAt: now() })
    return json({ id })
  }
  if ((match = path.match(/^\/inboxes\/([^/]+)$/))) {
    const index = inboxes.findIndex((one) => one.id === match![1])
    const inbox = inboxes[index]
    if (!inbox) return gone()
    if (method === "PATCH") {
      const patch = body as InboxBody
      if (patch.accept !== undefined) inbox.accept = patch.accept
      if (patch.landing !== undefined) {
        const landing = mailboxes.find((box) => box.id === patch.landing)
        if (!landing) return refuse("no_landing", "Pick one of your connected mailboxes for its mail to land in.", 422)
        inbox.landing = { id: landing.id, address: landing.address }
      }
    }
    if (method === "DELETE") inboxes.splice(index, 1)
    return empty()
  }
  return null
}
