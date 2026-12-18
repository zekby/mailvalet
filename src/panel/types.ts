// The names of what /api/panel answers and takes. The app calls the routes through their own types (`PanelApi`, src/panel/api.ts);
// what a route takes is the input of its schema. Types only: the app imports this file, so nothing here may run code.
import type * as z from "zod";
import type { Detail, Outcome } from "../mcp/activity.ts";
import type { Shield, ShieldGroup, ShieldKind } from "../core/shield.ts";
import type { AskState } from "../asks/store.ts";
import type { Level, Rules } from "../grants/rules.ts";
import type { Provider } from "../auth/providers.ts";
import type { ActivityCounts } from "./queries/activity.ts";
import type { AgentName, AgentSeen, GrantRow, GrantView } from "./queries/agent.ts";
import type { AgentRow, AgentsFound, AgentsOnly, AgentsSort } from "./queries/agents.ts";
import type { AsksOnly } from "./queries/asks.ts";
import type { Counts } from "./queries/counts.ts";
import type { MailboxesFound, MailboxesOnly, MailboxesSort, MailboxRow, MailboxView } from "./queries/mailboxes.ts";
import type { Named } from "./queries/names.ts";
import type { Counted, DayCount, OverviewDays } from "./queries/overview.ts";
import type { ManagerRow, May, NewManager } from "../manage/keys.ts";
import type { MailboxAuth, MailProvider, MailSignIn } from "../mailboxes/providers.ts";
import type { Accept } from "../gate/accept.ts";
import type { InboxRow } from "../gate/inboxes.ts";
import type { ACTIVITY_FILTER } from "./routes/activity.ts";
import type { AGENTS_QUERY, GRANT, GRANTS_QUERY, NEW_AGENT } from "./routes/agents.ts";
import type { ANSWER, ASKS_QUERY } from "./routes/asks.ts";
import type { CONNECT, MAILBOXES_QUERY, NAMES_QUERY, SIGN_IN } from "./routes/mailboxes.ts";
import type { CHANGE_INBOX, NEW_INBOX } from "./routes/inboxes.ts";
import type { NEW_MANAGER } from "./routes/managers.ts";
import type { SWITCHES } from "./routes/telegram.ts";
import type { DraftView } from "../asks/drafts.ts";
import type { TelegramState } from "../telegram/link.ts";

export type { Accept, InboxRow, ActivityCounts, AgentName, AgentRow, AgentsOnly, AgentsSort, AsksOnly, AskState, Counts, DayCount, Detail, DraftView, GrantRow, GrantView, Level, MailboxAuth, MailProvider, MailSignIn, MailboxesOnly, MailboxesSort, MailboxRow, MailboxView, ManagerRow, May, Named, NewManager, Outcome, OverviewDays, Provider, Rules, Shield, ShieldGroup, ShieldKind, TelegramState };

/** Seconds since 1970, as every time in the contract. */
export type Seconds = number;

export type PanelState = {
	me: { email: string };
	/** The accounts this Mailvalet takes for sign-in, and whether one of the person's is linked. A code to `me.email` always works. */
	signIn: { provider: Provider; linked: boolean }[];
	/** The providers a mailbox can be connected at by signing in there, instead of with an app password. */
	mailSignIn: MailSignIn[];
	/** Every agent's calls are refused while true. */
	paused: boolean;
	/** `limit` null: the operator gave this person no daily limit. */
	usage: { calls: number; limit: number | null };
	/** How many agents and mailboxes the person has. The lists come a page at a time. */
	counts: Counts;
	/** Sends that wait for the person's yes. */
	waiting: number;
	mcpUrl: string;
	/** Whether Mailvalet emails the person when a send waits. */
	noticesByMail: boolean;
	telegram: TelegramState;
	limits: { mailboxes: number; keyAgents: number; sendsPerDay: number; askDays: number; activityDays: number };
};

/** GET /agents: one page of the agents list, `size` rows each. A page past the end of any list answers its last page, and `page` says which. */
export type AgentsQuery = z.input<typeof AGENTS_QUERY>;
export type AgentsPage = AgentsFound & { size: number };

export type MailboxesQuery = z.input<typeof MAILBOXES_QUERY>;
export type MailboxesPage = MailboxesFound & { size: number };

/** GET /names/agents and /names/mailboxes: the first few a picker offers, as Named[]. */
export type NamesQuery = z.input<typeof NAMES_QUERY>;

/** GET /agents/:clientId: one agent, its counts and its newest calls. */
export type AgentPage = AgentSeen & { latest: ActivityView[] };
/** GET /agents/:clientId/grants: one page of the mailboxes the agent has access to. */
export type GrantsQuery = z.input<typeof GRANTS_QUERY>;
export type GrantsPage = { rows: GrantRow[]; total: number; page: number; size: number };
/** GET /agents/:clientId/grants/:mailboxId: what the editor of one grant starts from. `grant` null: no access now. */
export type GrantPage = { agent: AgentName; mailbox: MailboxView; grant: GrantView | null };

/**
 * GET /inboxes: agent inboxes (src/gate/README.md). `domains`: where this person may make them. `landings`: the connected mailboxes
 * an inbox's mail can land in. `sends`: whether an inbox can send on this copy.
 */
export type Inboxes = { rows: InboxRow[]; domains: string[]; landings: Named[]; max: number; sends: boolean };
/** POST /inboxes. `landing`: the id of the connected mailbox its mail is written into. `accept` left out: verified senders only. */
export type NewInboxBody = z.input<typeof NEW_INBOX>;
/** PATCH /inboxes/:id: who may write to it. */
export type InboxBody = z.input<typeof CHANGE_INBOX>;

/** A mailbox's folders and the addresses it sends as, read from the mail server now: what a grant's rules choose from. */
export type MailboxShape = { folders: { id: string; name: string; role: string | null }[]; addresses: string[] };

/**
 * With no server named, Mailvalet finds it. `server`: a JMAP server. `imap`, `smtp`: the names of those servers. `approved`: one exact server choice from discovery.
 */
export type ConnectBody = z.input<typeof CONNECT>;
/** A confirmation lists login choices. Send one exact choice in `approved`. */
export type ConnectError = "bad_input" | "bad_server" | "no_server" | "no_smtp" | "refused" | "unreachable" | "too_many" | "taken" | "slow_down" | "confirm";

/**
 * POST /mailboxes/sign-in/:provider answers where the panel sends the person; `mailboxId` names the mailbox of this address it
 * connects again. The provider sends them back to /panel/mailboxes with `?connected=1`, or with `?connect=` and a SignInError.
 */
export type SignInBody = z.input<typeof SIGN_IN>;
export type SignInStart = { url: string };
/** `denied`: access not given. `expired`: too slow, or not this browser's. `wrong_account`: the mail server did not take it for this address. `taken`: it is another of the person's mailboxes than the one connected again. */
export type SignInError = "denied" | "expired" | "wrong_account" | "no_smtp" | "unreachable" | "too_many" | "taken";

/** GET /provider?domain=: who hosts the domain's mail, found by its name and the servers its DNS names; null when unknown. */
export type ProviderAnswer = { provider: MailProvider | null };

export type NewAgentBody = z.input<typeof NEW_AGENT>;
/** The key is answered this once and kept nowhere. Also the answer of POST /agents/:clientId/key (a new key; the old one stops working). PATCH /agents/:clientId takes NewAgentBody to rename a key agent. */
export type NewAgent = { clientId: string; key: string };

export type GrantBody = z.input<typeof GRANT>;

export type AskView = {
	id: string;
	clientId: string;
	agent: string;
	mailboxId: string;
	mailbox: string;
	/** The host of the mailbox's mail server; null once the mailbox is gone. */
	server: string | null;
	state: AskState;
	reason: string | null;
	createdAt: Seconds;
	decidedAt: Seconds | null;
	expiresAt: Seconds;
	/** The draft as it is in the mailbox now, for a waiting ask; null when the mail server did not give it. */
	mail: DraftView | null;
};

/** GET /asks: one page of the sends. `counts`: of that agent and mailbox, by kind. */
export type AsksQuery = z.input<typeof ASKS_QUERY>;
export type AsksPage = { rows: AskView[]; total: number; counts: Record<AsksOnly, number>; page: number; size: number };

export type AnswerBody = z.input<typeof ANSWER>;
export type Answered = { state: AskState; reason: string | null };

export type ActivityView = {
	id: number;
	clientId: string;
	agent: string;
	mailboxId: string | null;
	mailbox: string | null;
	tool: string;
	outcome: Outcome;
	/** Why it did not run: the words Mailvalet chose. What the agent read may have said more (an address, a folder), which is not kept. */
	note: string | null;
	detail: Detail | null;
	at: Seconds;
	ms: number | null;
	/** Of a manager's call: the agent it was about, by name. */
	about?: string;
};
/** `next`: `?before=` for older rows; null at the end. */
export type ActivityFilter = z.input<typeof ACTIVITY_FILTER>;
export type ActivityPage = { rows: ActivityView[]; next: number | null };

/** A busy agent or mailbox. `name`: the agent's name or the mailbox's address; `here` false when it was removed since. */
export type Ranked = { id: string; name: string; here: boolean; calls: number };
/** GET /overview?days=7 or 30 (30 without it): the person's calls of their last 7 or 30 days as counts, and their newest calls. */
export type Overview = Pick<Counted, "byDay" | "ended" | "ms" | "waitingSince" | "shield"> & {
	days: OverviewDays;
	/** The busiest, busiest first. */
	agents: Ranked[];
	mailboxes: Ranked[];
	/** Every tool and event that was called, the most called first. */
	tools: { tool: string; calls: number }[];
	latest: ActivityView[];
};

/** GET /managers: the AI apps that may work on this panel over MCP (src/manage/), and the address they connect to. */
export type Managers = { rows: ManagerRow[]; max: number; mcpUrl: string };
/** POST /managers answers NewManager: the key is answered this once and kept nowhere. DELETE /managers/:id ends its key at once. */
export type NewManagerBody = z.input<typeof NEW_MANAGER>;

/** POST /telegram/link: a one-use link to the bot. PUT /telegram: the switches given. */
export type TelegramLink = { link: string; minutes: number };
export type SwitchesBody = z.input<typeof SWITCHES>;

/** Every refusal of the API: a code the app switches on and a sentence it can show. */
export type ApiError = { error: string; said: string; servers?: string[] };
