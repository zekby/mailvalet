// Whether an agent inbox holds now: the binding it was made with (`inbox_binding`, migrations/0004_domains.sql), read beside the
// inbox each time. Making an inbox, each delivery (src/gate/receive.ts) and each agent call (src/grants/store.ts) ask here, so a
// domain that lapses, is removed or leaves INBOX_DOMAINS closes its inboxes at the next mail or call.
import type { Env } from "../core/env.ts";
import { copySending, domainOf, inboxSending, sharedDomains, underShared } from "./names.ts";

export type HoldEnv = Pick<Env, "INBOX_DOMAINS" | "INBOX_SENDING" | "MAIL_OUT">;

/**
 * An inbox's binding and its domain, as HOLD_COLUMNS reads them. `bound` null: the inbox has no binding. `domainProvider`: how
 * the own domain gets its mail; `domainCarrier`: how it sends (src/domains/names.ts).
 */
export type Binding = {
	bound: string | null;
	shared: string | null;
	pausedAt: number | null;
	domainId: string | null;
	domainName: string | null;
	domainOwner: string | null;
	ownership: string | null;
	sending: string | null;
	domainProvider: string | null;
	domainCarrier: string | null;
};

/** `kind`: on a shared domain or the person's own. `sends`: its agents may send now. `paused`: the person stopped it. */
export type Hold = { kind: "shared" | "own"; sends: boolean; paused: boolean };

/** The joins that read an inbox's binding beside it; `inbox` is the alias of its `mailbox` or `mailbox_seen` row. */
export const HOLD_JOIN = (inbox: string): string => `LEFT JOIN inbox_binding hb ON hb.mailbox_id = ${inbox}.id LEFT JOIN inbox_domain hd ON hd.id = hb.domain_id`;
export const HOLD_COLUMNS =
	"hb.mailbox_id AS bound, hb.shared, hb.paused_at AS pausedAt, hb.domain_id AS domainId, hd.name AS domainName, hd.user_id AS domainOwner, hd.ownership, hd.sending, hd.provider AS domainProvider, hd.carrier AS domainCarrier";

/**
 * What the inbox holds now; null for nothing. A shared inbox holds while its domain is in INBOX_DOMAINS. An own one holds while its
 * domain is its person's and proven, and is no shared domain. Neither sends while paused or while the copy sends no inbox mail. A
 * shared one sends only through the copy's own Cloudflare sending; an own one only while its domain's sending is ready, and through
 * the copy's Cloudflare sending only when MAIL_OUT is bound.
 */
export function mayHold(env: HoldEnv, inbox: { userId: string; address: string }, binding: Binding): Hold | null {
	if (!binding.bound) return null;
	const domain = domainOf(inbox.address);
	const shared = sharedDomains(env);
	const paused = binding.pausedAt !== null;
	if (binding.shared !== null) return binding.shared === domain && shared.includes(domain) ? { kind: "shared", sends: copySending(env) && !paused, paused } : null;
	if (binding.domainOwner !== inbox.userId || binding.ownership !== "verified" || binding.domainName !== domain || underShared(shared, domain)) return null;
	const carried = binding.domainCarrier === "cloudflare" ? copySending(env) : inboxSending(env);
	return { kind: "own", sends: carried && !paused && binding.sending === "ready", paused };
}

/** A row read with HOLD_COLUMNS, apart: the row itself, and its binding. */
export function bindingApart<T extends Binding>(row: T): [Omit<T, keyof Binding>, Binding] {
	const { bound, shared, pausedAt, domainId, domainName, domainOwner, ownership, sending, domainProvider, domainCarrier, ...rest } = row;
	return [rest, { bound, shared, pausedAt, domainId, domainName, domainOwner, ownership, sending, domainProvider, domainCarrier }];
}
