// What the panel reads and changes of agent inboxes and own domains, cached by TanStack Query beside queries.ts. A change that
// answers a domain's view puts it in place of the cached one; the lists that show the domain are read again.
import { hashKey, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { DomainCloudflareBody, DomainProviderBody, DomainSendingBody, DomainView, InboxBody } from "../../../src/panel/types.ts"
import { domainApi, inboxApi } from "./domain-api.ts"
import { keys } from "./queries.ts"

const domainKeys = {
  list: ["domains", "list"] as const,
  one: (id: string) => ["domains", "one", id] as const,
}

/** The person's agent inboxes, the domains they may make one on, and the mailboxes one may land in. */
export const useInboxes = () => useQuery({ queryKey: keys.inboxes, queryFn: inboxApi.list })

/** The person's own domains, the copy's shared ones, and the ways a domain gets and sends its mail on this copy. */
export const useDomains = () => useQuery({ queryKey: domainKeys.list, queryFn: domainApi.list })

/** One domain with the records it needs, read when its page opens. */
export const useDomain = (id: string) => useQuery({ queryKey: domainKeys.one(id), queryFn: () => domainApi.one(id) })

export function useNewInbox() {
  const client = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: inboxApi.add,
    onSuccess: () => Promise.all([keys.inboxes, keys.mailboxes, keys.names, domainKeys.list].map((queryKey) => client.invalidateQueries({ queryKey }))),
  })
}

export function useChangeInbox() {
  const client = useQueryClient()
  return useMutation({ mutationFn: ({ id, ...body }: InboxBody & { id: string }) => inboxApi.change(id, body), onSuccess: () => client.invalidateQueries({ queryKey: keys.inboxes }) })
}

/** Removing an inbox removes every grant on it, so every view is read again. */
export function useRemoveInbox() {
  const client = useQueryClient()
  return useMutation({ mutationFn: inboxApi.remove, onSuccess: () => client.invalidateQueries() })
}

/**
 * After a change to a domain: its new view in place of the cached one (keeping what DNS told of it, apexConflict and cloudflare,
 * while refetching when the answer left them out), then the lists.
 */
function useSettle() {
  const client = useQueryClient()
  return (id: string, view?: DomainView, refresh = false) => {
    if (view) {
      client.setQueryData<DomainView>(domainKeys.one(id), (was) => (refresh && was ? { ...view, apexConflict: was.apexConflict, cloudflare: was.cloudflare } : view))
    }
    if (!view || refresh) void client.invalidateQueries({ queryKey: domainKeys.one(id) })
    return Promise.all([domainKeys.list, keys.inboxes].map((queryKey) => client.invalidateQueries({ queryKey })))
  }
}

export function useAddDomain() {
  const settle = useSettle()
  return useMutation({ gcTime: 0, mutationFn: domainApi.add, onSuccess: (view) => settle(view.id, view) })
}

export function useVerifyDomain() {
  const settle = useSettle()
  return useMutation({ mutationFn: domainApi.verify, onSuccess: (checked, id) => settle(id, checked.view, true) })
}

/** A relay's new secret is in this mutation's answer only: it is kept nowhere once the page that asked is left. */
export function useSetProvider() {
  const settle = useSettle()
  return useMutation({
    gcTime: 0,
    mutationFn: ({ id, body }: { id: string; body: DomainProviderBody }) => domainApi.setProvider(id, body),
    onSuccess: (set, { id }) => settle(id, set.view),
  })
}

/**
 * A setup in the person's own Cloudflare. Its token is in this mutation's variables only while it runs: the caller resets it once
 * the setup ends, and nothing keeps it after.
 */
export function useCloudflareSetup() {
  const settle = useSettle()
  return useMutation({
    gcTime: 0,
    mutationFn: ({ id, body }: { id: string; body: DomainCloudflareBody }) => domainApi.cloudflare(id, body),
    onSuccess: (done, { id }) => settle(id, done.view, true),
  })
}

/** Links to where the domain's records are set. Asked on demand: each asks DNS and counts against the hour's checks. */
export const useConnectLinks = () => useMutation({ mutationFn: domainApi.connect })

export function useSetSending() {
  const settle = useSettle()
  return useMutation({
    gcTime: 0,
    mutationFn: ({ id, body }: { id: string; body: DomainSendingBody }) => domainApi.setSending(id, body),
    onSuccess: (set, { id }) => settle(id, set.view, true),
  })
}

export function useDropSending() {
  const settle = useSettle()
  return useMutation({ mutationFn: domainApi.dropSending, onSuccess: (_answer, id) => settle(id) })
}

/** A test that went out sets an own carrier ready, and one that failed is kept as a check: either way the domain is read again. */
export function useTestSending() {
  const settle = useSettle()
  return useMutation({ mutationFn: domainApi.testSending, onSettled: (_answer, _error, id) => settle(id) })
}

/**
 * Removing a domain removes its inboxes and every grant on them, so every view is read again, but the domain's own: its page is
 * still open until the caller leaves it, and reading it now would only answer that it is gone.
 */
export function useRemoveDomain() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: domainApi.remove,
    onSuccess: (_answer, id) => client.invalidateQueries({ predicate: (query) => query.queryHash !== hashKey(domainKeys.one(id)) }),
  })
}
