// What the panel reads from the Worker, cached by TanStack Query. A change invalidates what it touched.
import { keepPreviousData, QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ActivityFilter, AgentsQuery, AnswerBody, AsksQuery, ConnectBody, GrantBody, GrantsQuery, InboxBody, MailboxesQuery, MailSignIn, NamesQuery, NewAgentBody, NewInboxBody, NewManagerBody, OverviewDays, Provider, SignInBody, SwitchesBody } from "../../../src/panel/types.ts"
import { api, type NameKind, PanelError } from "./api.ts"
import { clockZone } from "./time.ts"

const STATE_FRESH_MS = 15_000
const ASKS_POLL_MS = 20_000
const OVERVIEW_POLL_MS = 60_000
const SHAPE_FRESH_MS = 60_000
const LINK_POLL_MS = 3_000

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: STATE_FRESH_MS,
      // A refusal (a removed mailbox, a signed-out session) does not get better by asking again.
      retry: (count, error) => !(error instanceof PanelError && error.status > 0) && count < 2,
    },
  },
})

const keys = {
  state: ["state"] as const,
  asks: ["asks"] as const,
  activity: ["activity"] as const,
  overview: ["overview"] as const,
  agents: ["agents"] as const,
  mailboxes: ["mailboxes"] as const,
  inboxes: ["inboxes"] as const,
  names: ["names"] as const,
  managers: ["managers"] as const,
  shape: (mailboxId: string) => ["shape", mailboxId] as const,
  provider: (domain: string) => ["provider", domain] as const,
}

export const usePanelState = (watch = false) => useQuery({ queryKey: keys.state, queryFn: api.state, refetchInterval: watch ? ASKS_POLL_MS : false })

/** The state, asked again every few seconds while a Telegram link waits to be opened. */
export const useLinkWatch = (watching: boolean) => useQuery({ queryKey: keys.state, queryFn: api.state, refetchInterval: watching ? LINK_POLL_MS : false })

export const useShape = (mailboxId: string, enabled = true) =>
  useQuery({ queryKey: keys.shape(mailboxId), queryFn: () => api.shape(mailboxId), staleTime: SHAPE_FRESH_MS, enabled, retry: false })

/** Who hosts a domain's mail, asked once per domain: DNS changes far slower than a dialog stays open. */
export const useMailProvider = (domain: string, enabled: boolean) =>
  useQuery({ queryKey: keys.provider(domain), queryFn: () => api.provider(domain), staleTime: Infinity, enabled, retry: false })

/** One page of the sends. It is asked again every few seconds, so a new send shows without a reload. */
export const useAsks = (ask: AsksQuery) => useQuery({ queryKey: [...keys.asks, ask], queryFn: () => api.asks(ask), refetchInterval: ASKS_POLL_MS, placeholderData: keepPreviousData })

export const useActivity = (only: ActivityFilter) =>
  useInfiniteQuery({
    queryKey: [...keys.activity, "rows", only],
    queryFn: ({ pageParam }) => api.activity(pageParam, only),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.next,
  })

/** The counts of a choice, by this clock's days. */
export const useActivityCounts = (only: ActivityFilter) => useQuery({ queryKey: [...keys.activity, "counts", only, clockZone()], queryFn: () => api.activityCounts(only), placeholderData: keepPreviousData })

/** The counts of the days before stay on screen while those of another choice load. */
export const useOverview = (days: OverviewDays) => useQuery({ queryKey: [...keys.overview, days, clockZone()], queryFn: () => api.overview(days), placeholderData: keepPreviousData, refetchInterval: OVERVIEW_POLL_MS })

/** One page of the agents list. The page before stays on screen while the next loads. */
export const useAgents = (ask: AgentsQuery) => useQuery({ queryKey: [...keys.agents, "list", ask, clockZone()], queryFn: () => api.agents(ask), placeholderData: keepPreviousData })

export const useAgent = (clientId: string) => useQuery({ queryKey: [...keys.agents, "one", clientId, clockZone()], queryFn: () => api.agent(clientId) })

/** One page of the mailboxes an agent has access to. */
export const useGrants = (clientId: string, ask: GrantsQuery) =>
  useQuery({ queryKey: [...keys.agents, "grants", clientId, ask], queryFn: () => api.grants(clientId, ask), placeholderData: keepPreviousData })

/** What the editor of one grant starts from. */
export const useGrant = (clientId: string, mailboxId: string) => useQuery({ queryKey: [...keys.agents, "grant", clientId, mailboxId], queryFn: () => api.grant(clientId, mailboxId) })

/** One page of the mailboxes list. */
export const useMailboxes = (ask: MailboxesQuery) => useQuery({ queryKey: [...keys.mailboxes, ask, clockZone()], queryFn: () => api.mailboxes(ask), placeholderData: keepPreviousData })

/** The first few agents or mailboxes a picker offers for what was typed. */
export const useNames = (kind: NameKind, ask: NamesQuery, enabled = true) =>
  useQuery({ queryKey: [...keys.names, kind, ask], queryFn: () => api.names(kind, ask), placeholderData: keepPreviousData, enabled })

/** After a change to agents, mailboxes or grants: what the views drew from them is read again, agent inboxes' counts too. */
function useRefresh() {
  const client = useQueryClient()
  return () => Promise.all([keys.state, keys.agents, keys.mailboxes, keys.inboxes, keys.names, keys.overview].map((queryKey) => client.invalidateQueries({ queryKey })))
}

export function useConnect() {
  const refresh = useRefresh()
  return useMutation({ gcTime: 0, mutationFn: (body: ConnectBody) => api.connect(body), onSuccess: refresh })
}

/** Starts connecting a mailbox at its provider: the browser goes to the provider's consent page, and comes back to the mailboxes. */
export const useMailSignIn = () =>
  useMutation({ mutationFn: ({ provider, body }: { provider: MailSignIn; body: SignInBody }) => api.mailSignIn(provider, body), onSuccess: ({ url }) => window.location.assign(url) })

export function useRemoveMailbox() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.removeMailbox(id),
    onSuccess: () => client.invalidateQueries(),
  })
}

/** The person's agent inboxes, and whether this copy lets them make any. */
export const useInboxes = () => useQuery({ queryKey: keys.inboxes, queryFn: api.inboxes })

export function useNewInbox() {
  const client = useQueryClient()
  return useMutation({ gcTime: 0, mutationFn: (body: NewInboxBody) => api.newInbox(body), onSuccess: () => Promise.all([keys.inboxes, keys.mailboxes, keys.names].map((queryKey) => client.invalidateQueries({ queryKey }))) })
}

export function useChangeInbox() {
  const client = useQueryClient()
  return useMutation({ mutationFn: ({ id, ...body }: InboxBody & { id: string }) => api.changeInbox(id, body), onSuccess: () => client.invalidateQueries({ queryKey: keys.inboxes }) })
}

export function useRemoveInbox() {
  const client = useQueryClient()
  return useMutation({ mutationFn: (id: string) => api.removeInbox(id), onSuccess: () => client.invalidateQueries() })
}

export function useNewAgent() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (body: NewAgentBody) => api.newAgent(body), onSuccess: refresh })
}

export function useRemoveAgent() {
  const client = useQueryClient()
  return useMutation({ mutationFn: (clientId: string) => api.removeAgent(clientId), onSuccess: () => client.invalidateQueries() })
}

export function useRenameAgent() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ clientId, name }: { clientId: string; name: string }) => api.renameAgent(clientId, { name }), onSuccess: refresh })
}

export const useRenewKey = () => useMutation({ mutationFn: (clientId: string) => api.renewKey(clientId) })

export type GrantChange = { clientId: string; mailboxId: string; grant: GrantBody | null }

export function useChangeGrant() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ clientId, mailboxId, grant }: GrantChange) =>
      grant ? api.setGrant(clientId, mailboxId, grant) : api.removeGrant(clientId, mailboxId),
    onSuccess: refresh,
  })
}

export function useAnswer() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: AnswerBody & { id: string }) => api.answer(id, body),
    onSettled: () => Promise.all([keys.asks, keys.state, keys.activity, keys.overview, keys.agents, keys.mailboxes].map((queryKey) => client.invalidateQueries({ queryKey }))),
  })
}

export const useManagers = () => useQuery({ queryKey: keys.managers, queryFn: api.managers })

export function useNewManager() {
  const client = useQueryClient()
  return useMutation({ mutationFn: (body: NewManagerBody) => api.newManager(body), onSuccess: () => client.invalidateQueries({ queryKey: keys.managers }) })
}

export function useRemoveManager() {
  const client = useQueryClient()
  return useMutation({ mutationFn: (id: string) => api.removeManager(id), onSuccess: () => client.invalidateQueries({ queryKey: keys.managers }) })
}

export function usePause() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (paused: boolean) => api.pause(paused), onSuccess: refresh })
}

export const useDeleteAccount = () => useMutation({ mutationFn: api.deleteAccount })

/** Leaves the panel for the provider, which sends the person back to Settings. */
export const useLinkSignIn = () =>
  useMutation({ mutationFn: (provider: Provider) => api.linkSignIn(provider), onSuccess: ({ url }) => window.location.assign(url) })

export function useUnlinkSignIn() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (provider: Provider) => api.unlinkSignIn(provider), onSuccess: refresh })
}

export const useTelegramLink = () => useMutation({ gcTime: 0, mutationFn: api.telegramLink })

export function useTelegram() {
  const client = useQueryClient()
  const settle = () => client.invalidateQueries({ queryKey: keys.state })
  return {
    change: useMutation({ mutationFn: (body: SwitchesBody) => api.setTelegram(body), onSettled: settle }),
    unlink: useMutation({ mutationFn: api.unlinkTelegram, onSettled: settle }),
  }
}
