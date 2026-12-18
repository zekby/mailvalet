// Whether an agent inbox holds now: the binding it was made with (`inbox_binding`, migrations/0004_domains.sql), read beside the
// inbox each time. Making an inbox, each delivery (src/gate/receive.ts) and each agent call (src/grants/store.ts) ask here, so a
// domain that lapses, is removed or leaves INBOX_DOMAINS closes its inboxes at the next mail or call.
import type { Env } from "../core/env.ts";
import { domainOf, inboxSending, sharedDomains, underShared } from "./names.ts";

export type HoldEnv = Pick<Env, "INBOX_DOMAINS" | "INBOX_SENDING" | "MAIL_OUT">;

/** An inbox's binding and its domain, as HOLD_COLUMNS reads them. `bound` null: the inbox has no binding. */
export type Binding = {
	bound: string | null;
	shared: string | null;
	pausedAt: number | null;
	domainName: string | null;
	domainOwner: string | null;
	ownership: string | null;
	sending: string | null;
};

/** `kind`: on a shared domain or the person's own. `sends`: its agents may send now. `paused`: the person stopped it. */
export type Hold = { kind: "shared" | "own"; sends: boolean; paused: boolean };

/** The joins that read an inbox's binding beside it; `inbox` is the alias of its `mailbox` or `mailbox_seen` row. */
export const HOLD_JOIN = (inbox: string): string => `LEFT JOIN inbox_binding hb ON hb.mailbox_id = ${inbox}.id LEFT JOIN inbox_domain hd ON hd.id = hb.domain_id`;
export const HOLD_COLUMNS =
	"hb.mailbox_id AS bound, hb.shared, hb.paused_at AS pausedAt, hd.name AS domainName, hd.user_id AS domainOwner, hd.ownership, hd.sending";

/**
 * What the inbox holds now; null for nothing. A shared inbox holds while its domain is in INBOX_DOMAINS. An own one holds while its
 * domain is its person's and proven, and is no shared domain. Neither sends while paused, while the copy sends no inbox mail, or,
 * for an own domain, while the domain's sending is not ready.
 */
export function mayHold(env: HoldEnv, inbox: { userId: string; address: string }, binding: Binding): Hold | null {
	if (!binding.bound) return null;
	const domain = domainOf(inbox.address);
	const shared = sharedDomains(env);
	const paused = binding.pausedAt !== null;
	const sends = inboxSending(env) && !paused;
	if (binding.shared !== null) return binding.shared === domain && shared.includes(domain) ? { kind: "shared", sends, paused } : null;
	if (binding.domainOwner !== inbox.userId || binding.ownership !== "verified" || binding.domainName !== domain || underShared(shared, domain)) return null;
	return { kind: "own", sends: sends && binding.sending === "ready", paused };
}

/** A row read with HOLD_COLUMNS, apart: the row itself, and its binding. */
export function bindingApart<T extends Binding>(row: T): [Omit<T, keyof Binding>, Binding] {
	const { bound, shared, pausedAt, domainName, domainOwner, ownership, sending, ...rest } = row;
	return [rest, { bound, shared, pausedAt, domainName, domainOwner, ownership, sending }];
}
