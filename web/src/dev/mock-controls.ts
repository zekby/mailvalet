// The mock's panel controls: an agent's webhooks, the browsers signed in, the activity file, a mailbox's live check, a waiting
// send's draft edit and the person's notices.
import { fileOf, rowOf } from "../../../src/panel/queries/export.ts"
import type { AgentHooks, DraftEditBody, ExportFormat, HookView, MailboxTest, Notifications, NotificationsBody, NotificationsSet, NotifyTest, Sessions, SessionView } from "../../../src/panel/types.ts"
import { asks, DAY, mailboxes, now, shapes, start } from "./mock-data.ts"
import { empty, gone, json, refuse } from "./mock-http.ts"
import { callsOf } from "./mock-lists.ts"

const SECRET_BYTES = 32

const hooks: Record<string, HookView[]> = {
  c_claude: [
    { id: "hk_1", mailboxId: "mb_home", mailbox: "sam@rivers.family", name: "new_mail", host: "hooks.example.com", createdAt: start - 2 * DAY, expiresAt: start + 5 * DAY },
    { id: "hk_2", mailboxId: "mb_work", mailbox: "sam@northwind.studio", name: "new_mail", host: "agent.example.net", createdAt: start - 3600, expiresAt: start + DAY },
  ],
}

const sessions: SessionView[] = [
  { id: "s_here", createdAt: start - 3 * DAY, updatedAt: start - 60, expiresAt: start + 27 * DAY, current: true },
  { id: "s_phone", createdAt: start - 9 * DAY, updatedAt: start - 2 * 3600, expiresAt: start + 21 * DAY, current: false },
  { id: "s_laptop", createdAt: start - 20 * DAY, updatedAt: start - 6 * DAY, expiresAt: start + 10 * DAY, current: false },
]

const notices: Notifications = { mail: { asks: true, reconnect: true, domains: false }, byMail: true, webhook: null }

const newSecret = (): string => `whsec_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(SECRET_BYTES))))}`

function hookAnswer(method: string, path: string): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && (match = path.match(/^\/agents\/([^/]+)\/webhooks$/))) return json({ rows: hooks[match[1]!] ?? [] } satisfies AgentHooks)
  if (method === "DELETE" && (match = path.match(/^\/agents\/([^/]+)\/webhooks\/([^/]+)$/))) {
    const rows = hooks[match[1]!] ?? []
    const index = rows.findIndex((row) => row.id === match![2])
    if (index < 0) return gone()
    rows.splice(index, 1)
    return empty()
  }
  return null
}

function sessionAnswer(method: string, path: string): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/sessions") return json({ rows: sessions } satisfies Sessions)
  if (method === "POST" && path === "/sessions/revoke-others") {
    sessions.splice(0, sessions.length, ...sessions.filter((one) => one.current))
    return empty()
  }
  if (method === "DELETE" && (match = path.match(/^\/sessions\/([^/]+)$/))) {
    const index = sessions.findIndex((one) => one.id === match![1])
    if (index < 0) return gone()
    if (sessions[index]!.current) return refuse("current", "This is the browser you are using. Sign out here instead.", 409)
    sessions.splice(index, 1)
    return empty()
  }
  return null
}

function activityFile(query: URLSearchParams): Response {
  const format: ExportFormat = query.get("format") === "jsonl" ? "jsonl" : "csv"
  const file = fileOf(callsOf(query, true).map(rowOf), format)
  return new Response(file.body, { headers: { "content-type": file.type, "content-disposition": `attachment; filename="${file.name}"`, "cache-control": "no-store" } })
}

function testMailbox(id: string): Response {
  const box = mailboxes.find((one) => one.id === id)
  if (!box) return gone()
  const shape = shapes[id]
  if (!shape) return refuse("refused", "The mail server did not take the password.", 502)
  box.problem = null
  return json({ folders: shape.folders.length, addresses: shape.addresses.length } satisfies MailboxTest)
}

function editDraft(id: string, sent: DraftEditBody): Response {
  const ask = asks.find((one) => one.id === id)
  if (!ask) return gone()
  if (ask.state !== "waiting" || ask.expiresAt <= now()) return refuse("not_waiting", "This send no longer waits for an answer.", 409)
  if (ask.revision !== sent.revision) return refuse("stale", "The draft changed since you opened it. Read it again before you change it.", 409)
  if (!ask.mail) return refuse("no_draft", "The draft is no longer in Drafts.", 422)
  if (ask.mail.cut) return refuse("cut", "The draft is longer than Mailvalet reads, so it cannot be changed here. Change it in your mail app.", 422)
  ask.mail = { ...ask.mail, subject: sent.subject.trim(), text: sent.text }
  ask.revision += 1
  return json({ revision: ask.revision })
}

function noticeAnswer(method: string, path: string, body: unknown): Response | null {
  if (method === "GET" && path === "/notifications") return json(notices)
  if (method === "PUT" && path === "/notifications") {
    const { webhook, ...mail } = body as NotificationsBody
    let secret: string | null = null
    if (webhook !== undefined) {
      const url = URL.parse(webhook)
      if (url?.protocol !== "https:" || url.port !== "" || !url.hostname.includes(".")) return refuse("bad_url", "Give an https address on a public host name, like https://hooks.example.com/mailvalet.", 400)
      notices.webhook = { host: url.host, since: now() }
      secret = newSecret()
    }
    Object.assign(notices.mail, mail)
    return json({ view: notices, secret } satisfies NotificationsSet)
  }
  if (method === "DELETE" && path === "/notifications/webhook") {
    if (!notices.webhook) return gone()
    notices.webhook = null
    return empty()
  }
  if (method === "POST" && path === "/notifications/test") return notices.webhook ? json({ status: 200 } satisfies NotifyTest) : gone()
  return null
}

/** The control routes of the panel API, over the made-up data of mock-data.ts. */
export function controlsAnswer(method: string, path: string, query: URLSearchParams, body: unknown): Response | null {
  let match: RegExpMatchArray | null
  if (method === "GET" && path === "/activity/export") return activityFile(query)
  if (method === "POST" && (match = path.match(/^\/mailboxes\/([^/]+)\/test$/))) return testMailbox(match[1]!)
  if (method === "PATCH" && (match = path.match(/^\/asks\/([^/]+)\/draft$/))) return editDraft(match[1]!, body as DraftEditBody)
  return hookAnswer(method, path) ?? sessionAnswer(method, path) ?? noticeAnswer(method, path, body)
}
