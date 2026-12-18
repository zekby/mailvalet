// Calls to /api/panel through the Worker's own route types (`PanelApi`, src/panel/api.ts), so a changed route breaks this build.
import { hc, parseResponse } from "hono/client"
import { clockZone } from "./time.ts"
import type { PanelApi } from "../../../src/panel/api.ts"
import type { ActivityFilter, AgentsQuery, AnswerBody, ApiError, AsksQuery, ConnectBody, GrantBody, GrantsQuery, InboxBody, MailboxesQuery, MailSignIn, NamesQuery, NewAgentBody, NewInboxBody, NewManagerBody, OverviewDays, Provider, SignInBody, SwitchesBody } from "../../../src/panel/types.ts"

const SIGN_IN = "/sign-in"

/** A refusal of the API, with the sentence the Worker wrote for the person. */
export class PanelError extends Error {
  readonly code: string
  readonly status: number
  /** Of a `confirm` refusal: the mail servers the person is asked about. */
  readonly servers: string[]

  constructor(refusal: ApiError, status: number) {
    super(refusal.said)
    this.code = refusal.error
    this.status = status
    this.servers = refusal.servers ?? []
  }
}

const UNKNOWN: ApiError = { error: "unknown", said: "Something went wrong. Try again in a moment." }
const OFFLINE: ApiError = { error: "offline", said: "Mailvalet did not answer. Check your connection and try again." }

function isApiError(value: unknown): value is ApiError {
  return typeof value === "object" && value !== null && "error" in value && "said" in value
}

/**
 * The session ended (the Worker redirected the call to its sign-in page), or what was asked takes a fresh sign-in (`again`).
 * Go there, and come back here after.
 */
function signInAgain(again = false): never {
  const here = window.location.pathname + window.location.search
  window.location.assign(`${SIGN_IN}?${again ? "again=1&" : ""}next=${encodeURIComponent(here)}`)
  throw new PanelError({ error: "signed_out", said: again ? "Sign in again, then do that once more." : "Your session ended. Sign in again." }, 401)
}

/** Every call's fetch: an answer that is not ok throws a PanelError, so the client reads only answers that are. */
async function panelFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    // The global fetch at call time: `bun run dev:mock` replaces it after this module loads.
    response = await fetch(input, init)
  } catch {
    throw new PanelError(OFFLINE, 0)
  }
  if (response.redirected && new URL(response.url).pathname === SIGN_IN) signInAgain()
  if (response.ok) return response
  const sent: unknown = await response.json().catch(() => null)
  if (isApiError(sent) && sent.error === "sign_in_again") signInAgain(true)
  throw new PanelError(isApiError(sent) ? sent : UNKNOWN, response.status)
}

const client = hc<PanelApi>("/api/panel", { fetch: panelFetch, init: { credentials: "same-origin" } })
const agent = client.agents[":clientId"]
const grant = agent.grants[":mailboxId"]
const seg = encodeURIComponent

/** What a picker searches: the person's agents by name, or their mailboxes by address. */
export type NameKind = "agents" | "mailboxes"

export const api = {
  state: () => parseResponse(client.state.$get()),
  mailboxes: (query: MailboxesQuery) => parseResponse(client.mailboxes.$get({ query: { ...query, zone: clockZone() } })),
  names: (kind: NameKind, query: NamesQuery) => parseResponse(kind === "agents" ? client.names.agents.$get({ query }) : client.names.mailboxes.$get({ query })),
  provider: (domain: string) => parseResponse(client.provider.$get({ query: { domain } })),
  connect: (json: ConnectBody) => parseResponse(client.mailboxes.$post({ json })),
  mailSignIn: (provider: MailSignIn, json: SignInBody) => parseResponse(client.mailboxes["sign-in"][":provider"].$post({ param: { provider }, json })),
  removeMailbox: (id: string) => parseResponse(client.mailboxes[":id"].$delete({ param: { id: seg(id) } })),
  shape: (id: string) => parseResponse(client.mailboxes[":id"].shape.$get({ param: { id: seg(id) } })),
  inboxes: () => parseResponse(client.inboxes.$get()),
  newInbox: (json: NewInboxBody) => parseResponse(client.inboxes.$post({ json })),
  changeInbox: (id: string, json: InboxBody) => parseResponse(client.inboxes[":id"].$patch({ param: { id: seg(id) }, json })),
  removeInbox: (id: string) => parseResponse(client.inboxes[":id"].$delete({ param: { id: seg(id) } })),
  agents: (query: AgentsQuery) => parseResponse(client.agents.$get({ query: { ...query, zone: clockZone() } })),
  newAgent: (json: NewAgentBody) => parseResponse(client.agents.$post({ json })),
  agent: (clientId: string) => parseResponse(agent.$get({ param: { clientId: seg(clientId) }, query: { zone: clockZone() } })),
  removeAgent: (clientId: string) => parseResponse(agent.$delete({ param: { clientId: seg(clientId) } })),
  renameAgent: (clientId: string, json: NewAgentBody) => parseResponse(agent.$patch({ param: { clientId: seg(clientId) }, json })),
  renewKey: (clientId: string) => parseResponse(agent.key.$post({ param: { clientId: seg(clientId) } })),
  grants: (clientId: string, query: GrantsQuery) => parseResponse(agent.grants.$get({ param: { clientId: seg(clientId) }, query })),
  grant: (clientId: string, mailboxId: string) => parseResponse(grant.$get({ param: { clientId: seg(clientId), mailboxId: seg(mailboxId) } })),
  setGrant: (clientId: string, mailboxId: string, json: GrantBody) => parseResponse(grant.$put({ param: { clientId: seg(clientId), mailboxId: seg(mailboxId) }, json })),
  removeGrant: (clientId: string, mailboxId: string) => parseResponse(grant.$delete({ param: { clientId: seg(clientId), mailboxId: seg(mailboxId) } })),
  asks: (query: AsksQuery) => parseResponse(client.asks.$get({ query })),
  answer: (id: string, json: AnswerBody) => parseResponse(client.asks[":id"].$post({ param: { id: seg(id) }, json })),
  activity: (before: number | null, only: ActivityFilter) => parseResponse(client.activity.$get({ query: { ...only, before: before ?? undefined } })),
  activityCounts: (only: ActivityFilter) => parseResponse(client.activity.counts.$get({ query: { ...only, zone: clockZone() } })),
  overview: (days: OverviewDays) => parseResponse(client.overview.$get({ query: { days, zone: clockZone() } })),
  linkSignIn: (provider: Provider) => parseResponse(client["sign-in"][":provider"].$post({ param: { provider } })),
  unlinkSignIn: (provider: Provider) => parseResponse(client["sign-in"][":provider"].$delete({ param: { provider } })),
  managers: () => parseResponse(client.managers.$get()),
  newManager: (json: NewManagerBody) => parseResponse(client.managers.$post({ json })),
  removeManager: (id: string) => parseResponse(client.managers[":id"].$delete({ param: { id: seg(id) } })),
  pause: (paused: boolean) => parseResponse(client.pause.$post({ json: { paused } })),
  telegramLink: () => parseResponse(client.telegram.link.$post()),
  setTelegram: (json: SwitchesBody) => parseResponse(client.telegram.$put({ json })),
  unlinkTelegram: () => parseResponse(client.telegram.$delete()),
  deleteAccount: () => parseResponse(client["delete-account"].$post({ json: { sure: true } })),
}

const NOT_FOUND = 404

/** The call's answer was that what it asked for is not here: it was removed, or it is not this person's. */
export const isGone = (error: unknown): boolean => error instanceof PanelError && error.status === NOT_FOUND

/** The sentence to show for any error a call threw. */
export const saidOf = (error: unknown): string => (error instanceof PanelError ? error.message : UNKNOWN.said)
