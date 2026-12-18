// Calls to /api/panel for agent inboxes and own domains, through the Worker's own route types like api.ts.
import { parseResponse } from "hono/client"
import type { DomainCloudflareBody, DomainProviderBody, DomainSendingBody, InboxBody, NewDomainBody, NewInboxBody } from "../../../src/panel/types.ts"
import { client, seg } from "./api.ts"

const inbox = client.inboxes[":id"]
const domain = client.domains[":id"]
const of = (id: string) => ({ param: { id: seg(id) } })

export const inboxApi = {
  list: () => parseResponse(client.inboxes.$get()),
  add: (json: NewInboxBody) => parseResponse(client.inboxes.$post({ json })),
  change: (id: string, json: InboxBody) => parseResponse(inbox.$patch({ ...of(id), json })),
  remove: (id: string) => parseResponse(inbox.$delete(of(id))),
}

export const domainApi = {
  list: () => parseResponse(client.domains.$get()),
  add: (json: NewDomainBody) => parseResponse(client.domains.$post({ json })),
  one: (id: string) => parseResponse(domain.$get(of(id))),
  verify: (id: string) => parseResponse(domain.verify.$post(of(id))),
  remove: (id: string) => parseResponse(domain.$delete(of(id))),
  setProvider: (id: string, json: DomainProviderBody) => parseResponse(domain.provider.$put({ ...of(id), json })),
  connect: (id: string) => parseResponse(domain.connect.$post(of(id))),
  cloudflare: (id: string, json: DomainCloudflareBody) => parseResponse(domain.cloudflare.$post({ ...of(id), json })),
  setSending: (id: string, json: DomainSendingBody) => parseResponse(domain.sending.$put({ ...of(id), json })),
  dropSending: (id: string) => parseResponse(domain.sending.$delete(of(id))),
  testSending: (id: string) => parseResponse(domain.sending.test.$post(of(id))),
}
