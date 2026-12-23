// The made-up person of `bun run dev:mock`: a few mailboxes and agents written by hand, and a crowd of generated ones, so every
// list has more than one page.
import type { ActivityView, AskView, GrantView, MailboxShape, MailboxView, Outreach } from "../../../src/panel/types.ts"

export const DAY = 86_400
export const now = () => Math.floor(Date.now() / 1000)
export const start = now()

export type MockAgent = { clientId: string; name: string; keyed: boolean; lastCallAt: number | null; grants: GrantView[]; calls: number[] }

const week = (calls: (day: number) => number): number[] => Array.from({ length: 7 }, (_, day) => calls(day))

export const mailboxes: MailboxView[] = [
  { id: "mb_home", address: "sam@rivers.family", server: "imap.gmail.com", problem: null, auth: "google", createdAt: start - 40 * DAY },
  { id: "mb_work", address: "sam@northwind.studio", server: "jmap.northwind.studio", problem: null, auth: "password", createdAt: start - 12 * DAY },
  { id: "mb_old", address: "sam.rivers@oldmail.net", server: "oldmail.net", problem: "reconnect", auth: "password", createdAt: start - 200 * DAY },
  ...Array.from({ length: 40 }, (_, index): MailboxView => ({
    id: `mb_gen${index}`,
    address: `${["help", "billing", "sales", "orders", "press"][index % 5]}${index + 1}@example.com`,
    server: ["imap.mail.me.com", "outlook.office365.com", "mail.example.com", "imap.gmail.com:993"][index % 4]!,
    problem: index % 13 === 5 ? "reconnect" : null,
    auth: index % 4 === 1 ? "microsoft" : "password",
    createdAt: start - (index + 1) * 3 * DAY,
  })),
]

export const shapes: Record<string, MailboxShape> = {
  mb_home: {
    folders: [
      { id: "f_in", name: "Inbox", role: "inbox" },
      { id: "f_sent", name: "Sent", role: "sent" },
      { id: "f_drafts", name: "Drafts", role: "drafts" },
      { id: "f_arch", name: "Archive", role: "archive" },
      { id: "f_bills", name: "Bills", role: null },
      { id: "f_kids", name: "Bills/School", role: null },
      { id: "f_travel", name: "Travel", role: null },
      { id: "f_trash", name: "Trash", role: "trash" },
      { id: "f_junk", name: "Junk", role: "junk" },
    ],
    addresses: ["sam@rivers.family", "hello@rivers.family"],
  },
  mb_work: {
    folders: [
      { id: "w_in", name: "Inbox", role: "inbox" },
      { id: "w_sent", name: "Sent", role: "sent" },
      { id: "w_drafts", name: "Drafts", role: "drafts" },
      { id: "w_clients", name: "Clients", role: null },
      { id: "w_trash", name: "Trash", role: "trash" },
    ],
    addresses: ["sam@northwind.studio", "invoices@northwind.studio"],
  },
}

/** The outreach limits of mailboxes and agent inboxes that have some, by id. */
export const limits = new Map<string, Outreach>([["mb_work", { perDay: 20, perHour: 5, perMail: 3, addressDays: 7, domainDays: 1, links: 2, known: ["*@northwind.studio"] }]])

const sample = new URLSearchParams(location.search).get("sample")
export const studio = sample === "studio"
const assistant = studio ? "Studio assistant" : "Home assistant"
const LEVELS = ["codes", "read", "draft", "ask", "full"] as const

export const agents: MockAgent[] = [
  {
    clientId: "c_claude",
    name: "Claude",
    keyed: false,
    lastCallAt: start - 240,
    grants: [
      { mailboxId: "mb_home", level: "ask", rules: { folders: ["f_in", "f_bills"], days: 90, send: { replyOnly: true } }, expiresAt: null },
      { mailboxId: "mb_work", level: "read", rules: { from: ["*@northwind.studio"] }, expiresAt: start + 6 * DAY },
      ...Array.from({ length: 12 }, (_, index): GrantView => ({ mailboxId: `mb_gen${index}`, level: LEVELS[index % 5]!, rules: index % 2 ? { days: 30 } : {}, expiresAt: null })),
    ],
    calls: week((day) => 120 + day * 9),
  },
  { clientId: "c_home", name: assistant, keyed: true, lastCallAt: start - 3 * 3600, grants: [{ mailboxId: "mb_home", level: "codes", rules: {}, expiresAt: null }, { mailboxId: "mb_work", level: "ask", rules: { folders: ["w_in"], days: 7, send: { replyOnly: true } }, expiresAt: null }], calls: week((day) => 80 + day * 9) },
  { clientId: "c_cursor", name: "Cursor", keyed: false, lastCallAt: start - 2200, grants: [{ mailboxId: "mb_work", level: "full", rules: { send: { to: ["*@northwind.studio"], perDay: 10 } }, expiresAt: null }], calls: [4, 8, 9, 1, 0, 7, 12] },
  { clientId: "c_new", name: "Morning digest", keyed: true, lastCallAt: null, grants: [], calls: week(() => 0) },
  ...Array.from({ length: 61 }, (_, index): MockAgent => {
    const quiet = index % 5 === 4
    return {
      clientId: `c_gen${index}`,
      name: `${["Inbox", "Invoice", "Travel", "Support", "Digest", "Calendar"][index % 6]} helper ${index + 1}`,
      keyed: index % 3 === 0,
      lastCallAt: quiet ? null : start - index * 4000,
      grants: Array.from({ length: index % 4 }, (_, held): GrantView => ({ mailboxId: `mb_gen${(index + held * 7) % 40}`, level: LEVELS[(index + held) % 5]!, rules: {}, expiresAt: null })),
      calls: week((day) => (quiet ? 0 : (index * 13 + day * 29) % 90)),
    }
  }),
]

if (studio) {
  mailboxes.length = 2
  agents.length = 4
  agents[0]!.grants.length = 2
}

const draft: AskView["mail"] = {
  from: "sam@rivers.family",
  to: ["office@greenfield-school.org"],
  cc: ["alex@rivers.family"],
  bcc: [],
  subject: "Re: Field trip form for Mia",
  text: "Hello Ms. Park,\n\nThank you for the reminder. Mia can join the field trip on Friday. The signed form is attached.\n\nShe has no food allergies. Please call me at the number on file if anything changes.\n\nBest,\nSam Rivers",
  cut: false,
  files: ["field-trip-form.pdf"],
}
const claude = { clientId: "c_claude", agent: "Claude", mailboxId: "mb_home", mailbox: "sam@rivers.family", server: "imap.gmail.com", reason: null }

export const asks: AskView[] = [
  { id: "a1", ...claude, state: "waiting", createdAt: start - 600, decidedAt: null, expiresAt: start + 7 * DAY - 600, revision: 0, mail: draft },
  { id: "a2", ...claude, state: "waiting", createdAt: start - 5 * 3600, decidedAt: null, expiresAt: start + 7 * DAY - 5 * 3600, revision: 0, mail: null },
  ...Array.from({ length: 11 }, (_, index): AskView => ({
    id: `aw${index}`,
    clientId: "c_home",
    agent: assistant,
    mailboxId: "mb_work",
    mailbox: "sam@northwind.studio",
    server: "jmap.northwind.studio",
    state: "waiting",
    reason: null,
    createdAt: start - (index + 2) * 2400,
    decidedAt: null,
    expiresAt: start + 6 * DAY,
    revision: 0,
    mail: { from: "sam@northwind.studio", to: [`client${index + 1}@example.com`], cc: [], bcc: [], subject: `Re: Order ${4400 + index}`, text: `Hello,\n\nYour order ${4400 + index} ships tomorrow.\n\nBest,\nSam`, cut: false, files: [] },
  })),
  ...Array.from({ length: 40 }, (_, index): AskView => {
    const state = index % 9 === 4 ? "failed" : index % 4 === 1 ? "declined" : "sent"
    return { id: `ad${index}`, ...claude, state, reason: state === "failed" ? "Nobody answered in 7 days." : null, createdAt: start - (index + 1) * DAY, decidedAt: start - (index + 1) * DAY + 900, expiresAt: start + DAY, revision: 0, mail: null }
  }),
]

if (studio) {
  const requests = asks.filter((ask) => ask.id.startsWith("aw")).slice(-2)
  const visible = asks.filter((ask) => ask.id === "a1" || requests.includes(ask) || ask.state !== "waiting")
  asks.splice(0, asks.length, ...visible)
  const waiting = asks.filter((ask) => ask.state === "waiting")
  waiting.forEach((ask, index) => {
    ask.createdAt = start - (2 + index * 3) * 60
    ask.expiresAt = ask.createdAt + 7 * DAY
  })
  const latest = requests[0]!.mail!
  latest.subject = "Re: Delivery window for order 4409"
  latest.to = ["orders@example.com"]
  latest.text = "Hi,\n\nYour prints will ship tomorrow. The courier will email you a tracking link as soon as the package leaves our studio.\n\nBest,\nSam"
  const first = requests[1]!.mail!
  first.subject = "Re: Spring catalog proofs"
  first.to = ["alex@example.com"]
  first.text = "Hi Alex,\n\nThe cover looks great. Please print 500 copies on matte stock.\n\nThanks,\nSam"
}

const TOOLS = ["search_mail", "read_mail", "send_mail", "get_code", "draft_mail", "list_mailboxes", "organize_mail", "get_attachment"] as const
let at = start - (studio ? 15 * 60 : 60)
export const history: ActivityView[] = Array.from({ length: 420 }, (_, index) => {
  const tool = TOOLS[index % TOOLS.length]!
  const agent = agents[tool === "get_code" || index % 13 === 4 ? 1 : index % 3 === 1 ? 2 : 0]!
  const refused = index % 11 === 4
  const failed = index % 23 === 7
  const mailboxId = tool === "list_mailboxes" ? null : agent.clientId === "c_home" && tool !== "get_code" ? "mb_work" : (agent.grants[0]?.mailboxId ?? null)
  at -= index < 5 ? (index + 2) * 60 : 600 + (index * 37) % 3000 + Math.floor(3600 * (1 + Math.sin(index / 11)))
  return {
    id: 1000 - index,
    clientId: agent.clientId,
    agent: agent.name,
    mailboxId,
    mailbox: mailboxes.find((box) => box.id === mailboxId)?.address ?? null,
    tool,
    outcome: refused ? "refused" : failed ? "failed" : tool === "send_mail" && agent.clientId === "c_claude" ? "asked" : "done",
    note: refused ? "This agent may only answer mail it can read: write the draft with draft_mail and `reply_to`. The person can change this in their Mailvalet panel." : failed ? "The mail server did not answer in time." : null,
    detail: tool === "search_mail" ? { count: (index * 7) % 30, mails: [], ...(index % 5 === 0 ? { shield: { codes: 1 + (index % 3), hidden: 2 } } : {}) } : tool === "read_mail" ? { mails: ["m1"], ...(index % 4 === 1 ? { shield: { invisible: 1 } } : {}) } : tool === "send_mail" && !refused ? { sent: agent.clientId !== "c_claude" } : refused ? { shield: { send_reply: 1 } } : null,
    at,
    ms: 80 + ((index * 37) % 900),
  }
})

if (sample === "empty") {
  mailboxes.length = 0
  agents.length = 0
  asks.length = 0
  history.length = 0
}
