// What the panel reads and changes for its controls, cached by TanStack Query beside queries.ts: an agent's webhooks, the browsers
// signed in, the activity export, a mailbox's live check and outreach limits, a waiting send's draft edit and the person's notices.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { DraftEditBody, Notifications, Outreach } from "../../../src/panel/types.ts"
import { controlsApi, downloadActivity } from "./controls-api.ts"
import { keys } from "./queries.ts"

const controlKeys = {
  hooks: (clientId: string) => ["hooks", clientId] as const,
  sessions: ["sessions"] as const,
  notifications: ["notifications"] as const,
}

export const useAgentHooks = (clientId: string) => useQuery({ queryKey: controlKeys.hooks(clientId), queryFn: () => controlsApi.hooks(clientId) })

export function useRevokeHook(clientId: string) {
  const client = useQueryClient()
  return useMutation({ mutationFn: (id: string) => controlsApi.revokeHook(clientId, id), onSuccess: () => client.invalidateQueries({ queryKey: controlKeys.hooks(clientId) }) })
}

export const useSessions = () => useQuery({ queryKey: controlKeys.sessions, queryFn: controlsApi.sessions })

export function useRevokeSession() {
  const client = useQueryClient()
  return useMutation({ mutationFn: controlsApi.revokeSession, onSuccess: () => client.invalidateQueries({ queryKey: controlKeys.sessions }) })
}

export function useRevokeOthers() {
  const client = useQueryClient()
  return useMutation({ mutationFn: controlsApi.revokeOthers, onSuccess: () => client.invalidateQueries({ queryKey: controlKeys.sessions }) })
}

export const useExportActivity = () => useMutation({ mutationFn: downloadActivity })

/** A check that worked may clear a mailbox's mark, and one refused may set it: the list is read again either way. */
export function useTestMailbox() {
  const client = useQueryClient()
  return useMutation({ mutationFn: controlsApi.testMailbox, onSettled: () => client.invalidateQueries({ queryKey: keys.mailboxes }) })
}

/** The limits of a mailbox or an agent inbox: either list may hold it. */
export function useSetOutreach() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, limits }: { id: string; limits: Outreach }) => controlsApi.setOutreach(id, limits),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: keys.mailboxes }), client.invalidateQueries({ queryKey: keys.inboxes })]),
  })
}

/** An edit moves the send to a new draft: the sends are read again, refused or not, so a stale view gives way to the new one. */
export function useEditDraft() {
  const client = useQueryClient()
  return useMutation({ mutationFn: ({ id, ...json }: DraftEditBody & { id: string }) => controlsApi.editDraft(id, json), onSettled: () => client.invalidateQueries({ queryKey: keys.asks }) })
}

export const useNotifications = () => useQuery({ queryKey: controlKeys.notifications, queryFn: controlsApi.notifications })

/** A new webhook's secret is in this mutation's answer only: it is kept nowhere once the dialog that shows it closes. */
export function useSetNotifications() {
  const client = useQueryClient()
  return useMutation({ gcTime: 0, mutationFn: controlsApi.setNotifications, onSuccess: (set) => client.setQueryData<Notifications>(controlKeys.notifications, set.view) })
}

export function useDropWebhook() {
  const client = useQueryClient()
  return useMutation({ mutationFn: controlsApi.dropWebhook, onSuccess: () => client.invalidateQueries({ queryKey: controlKeys.notifications }) })
}

export const useTestWebhook = () => useMutation({ mutationFn: controlsApi.testWebhook })
