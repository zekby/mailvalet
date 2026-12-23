// Calls to /api/panel for the panel's controls (src/panel/types-controls.ts), through the Worker's own route types like api.ts.
import { parseResponse } from "hono/client"
import type { DraftEditBody, ExportQuery, NotificationsBody, Outreach } from "../../../src/panel/types.ts"
import { client, seg } from "./api.ts"

/** How long a downloaded file's address stays open after its click: the browser reads it first. */
const DOWNLOAD_KEEP_MS = 10_000

const of = (id: string) => ({ param: { id: seg(id) } })
const hooks = client.agents[":clientId"].webhooks

export const controlsApi = {
  hooks: (clientId: string) => parseResponse(hooks.$get({ param: { clientId: seg(clientId) } })),
  revokeHook: (clientId: string, id: string) => parseResponse(hooks[":id"].$delete({ param: { clientId: seg(clientId), id: seg(id) } })),
  sessions: () => parseResponse(client.sessions.$get()),
  revokeSession: (id: string) => parseResponse(client.sessions[":id"].$delete(of(id))),
  revokeOthers: () => parseResponse(client.sessions["revoke-others"].$post()),
  testMailbox: (id: string) => parseResponse(client.mailboxes[":id"].test.$post(of(id))),
  setOutreach: (id: string, json: Outreach) => parseResponse(client.mailboxes[":id"].outreach.$put({ ...of(id), json })),
  editDraft: (id: string, json: DraftEditBody) => parseResponse(client.asks[":id"].draft.$patch({ ...of(id), json })),
  notifications: () => parseResponse(client.notifications.$get()),
  setNotifications: (json: NotificationsBody) => parseResponse(client.notifications.$put({ json })),
  dropWebhook: () => parseResponse(client.notifications.webhook.$delete()),
  testWebhook: () => parseResponse(client.notifications.test.$post()),
}

/** Asks for the activity record as a file and hands it to the browser to save. A refusal throws a PanelError, as every call does. */
export async function downloadActivity(query: ExportQuery): Promise<void> {
  const answer = await client.activity.export.$get({ query })
  const name = /filename="([^"]+)"/.exec(answer.headers.get("content-disposition") ?? "")?.[1] ?? `mailvalet-activity.${query.format ?? "csv"}`
  const url = URL.createObjectURL(await answer.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_KEEP_MS)
}
