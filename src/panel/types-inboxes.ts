// The names of what /api/panel answers and takes for agent inboxes and domains (src/gate/, src/domains/). Types only: the panel app
// imports this file through types.ts, so nothing here may run code.
import type * as z from "zod";
import type { Hold } from "../domains/hold.ts";
import type { DomainProvider } from "../domains/names.ts";
import type { DnsRecord, DomainCheck, DomainRow, DomainView, Ownership, Receiving, Sending } from "../domains/store.ts";
import type { Outcome } from "../domains/check.ts";
import type { Accept } from "../gate/accept.ts";
import type { InboxRow } from "../gate/inboxes.ts";
import type { Named } from "./queries/names.ts";
import type { NEW_DOMAIN } from "./routes/domains.ts";
import type { CHANGE_INBOX, NEW_INBOX } from "./routes/inboxes.ts";

export type { Accept, DnsRecord, DomainCheck, DomainProvider, DomainRow, DomainView, Hold, InboxRow, Ownership, Receiving, Sending };

/**
 * GET /inboxes: the person's agent inboxes (src/gate/README.md). `domains`: the domains the person may make one on now, the copy's
 * shared ones first, then their own proven ones; none, and the person makes none. `landings`: the connected mailboxes an inbox's
 * mail can land in. `sends`: whether an inbox can send at all on this copy.
 */
export type Inboxes = { rows: InboxRow[]; domains: string[]; landings: Named[]; max: number; sends: boolean };
/** POST /inboxes. `landing`: the id of the connected mailbox its mail is written into. `accept` left out: verified senders only. */
export type NewInboxBody = z.input<typeof NEW_INBOX>;
/** PATCH /inboxes/:id: who may write to it, a pause (no mail in, none out), the connected mailbox it lands in; at least one. */
export type InboxBody = z.input<typeof CHANGE_INBOX>;
/** Why POST /inboxes did not make one: the `error` of its ApiError. */
export type NewInboxError = "provisioning_off" | "bad_address" | "not_your_domain" | "reserved" | "retired" | "taken" | "too_many" | "no_landing" | "landing_failed";

/**
 * GET /domains: the person's own domains, the copy's shared domains (inboxes on them answer only, a few a day), the ways a domain
 * can get its mail, whether new domains and inboxes can be made now, and the limits.
 */
export type Domains = {
	rows: DomainRow[];
	shared: string[];
	providers: DomainProvider[];
	provisioning: boolean;
	limits: { domains: number; sharedInboxes: number; sharedRecipientsADay: number };
};
/** POST /domains answers the new domain's DomainView: the records to add at its DNS host. Then POST /domains/:id/verify. */
export type NewDomainBody = z.input<typeof NEW_DOMAIN>;
export type NewDomainError = "provisioning_off" | "bad_name" | "shared" | "yours" | "too_many";
/** POST /domains/:id/verify: what this check found, and the domain after it. */
export type DomainChecked = { outcome: Outcome; view: DomainView };
export type { Outcome as DomainOutcome };
