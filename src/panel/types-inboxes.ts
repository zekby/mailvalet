// The names of what /api/panel answers and takes for agent inboxes and domains (src/gate/, src/domains/). Types only: the panel app
// imports this file through types.ts, so nothing here may run code.
import type * as z from "zod";
import type { Outcome } from "../domains/check.ts";
import type { CLOUDFLARE_BODY, CloudflareDone, CloudflareSetError } from "../domains/cloudflare-setup.ts";
import type { Connect, ConnectLink } from "../domains/connect.ts";
import type { Hold } from "../domains/hold.ts";
import type { CarrierKind, ChosenProvider, DomainProvider } from "../domains/names.ts";
import type { SENDING_BODY, SendingError, Tested } from "../domains/sending.ts";
import type { PROVIDER_BODY, ProviderSetError } from "../domains/setup.ts";
import type { ApexConflict, CloudflareFit, DnsRecord, DomainCheck, DomainRow, DomainView, Ownership, Receiving, Sending } from "../domains/store.ts";
import type { Accept } from "../gate/accept.ts";
import type { InboxRow } from "../gate/inboxes.ts";
import type { Named } from "./queries/names.ts";
import type { NEW_DOMAIN } from "./routes/domains.ts";
import type { CHANGE_INBOX, NEW_INBOX } from "./routes/inboxes.ts";

export type { Accept, ApexConflict, CarrierKind, ChosenProvider, CloudflareFit, DnsRecord, DomainCheck, DomainProvider, DomainRow, DomainView, Hold, InboxRow, Ownership, Receiving, Sending };

/**
 * GET /inboxes: the person's agent inboxes (src/gate/README.md). `domains`: the domains the person may make one on now, the copy's
 * shared ones first, then their own proven ones; none, and the person makes none. `landings`: the connected mailboxes an inbox's
 * mail can land in. `sends`: whether inboxes send at all on this copy (INBOX_SENDING).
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
 * can get its mail and send on this copy, whether new domains and inboxes can be made now, and the limits.
 */
export type Domains = {
	rows: DomainRow[];
	shared: string[];
	providers: ChosenProvider[];
	carriers: CarrierKind[];
	provisioning: boolean;
	limits: { domains: number; sharedInboxes: number; sharedRecipientsADay: number };
};
/**
 * POST /domains answers the new domain's DomainView: the records to add at its DNS host, and `apexConflict` when its mail already
 * goes elsewhere. It starts on `none`; PUT /domains/:id/provider sets how its mail comes in. Then POST /domains/:id/verify.
 */
export type NewDomainBody = z.input<typeof NEW_DOMAIN>;
export type NewDomainError = "provisioning_off" | "bad_name" | "shared" | "yours" | "too_many";
/** POST /domains/:id/verify: what this check found, and the domain after it. */
export type DomainChecked = { outcome: Outcome; view: DomainView };
export type { Outcome as DomainOutcome };

/** PUT /domains/:id/provider: `relay` makes a new secret, `resend` takes the person's key. */
export type DomainProviderBody = z.input<typeof PROVIDER_BODY>;
/** `secret`: the relay's new secret, answered this once; the relay Worker posts to `view.endpoint` with it. */
export type DomainProviderSet = { view: DomainView; secret: string | null };
export type DomainProviderError = Exclude<ProviderSetError, "not_found">;
/**
 * POST /domains/:id/cloudflare: a one-time token, never kept. `relay` sets up the relay with Email Routing at a zone's apex;
 * `records` writes the records the domain needs now. `replaceCatchAll`: the person agreed to replace a catch-all in use (409
 * `catch_all_in_use` asks). The answer has the domain checked after it, and where to delete the token.
 */
export type DomainCloudflareBody = z.input<typeof CLOUDFLARE_BODY>;
export type DomainCloudflareSet = CloudflareDone;
export type DomainCloudflareError = Exclude<CloudflareSetError, "not_found">;
/** POST /domains/:id/connect: links to where the domain's records are set. */
export type DomainConnect = Connect;
export type { ConnectLink as DomainConnectLink };

/** PUT /domains/:id/sending: this copy's Cloudflare, the person's SMTP server (tried first), or their Resend key. */
export type DomainSendingBody = z.input<typeof SENDING_BODY>;
/** `ready`: the domain's inboxes may send now. A Resend domain not yet verified there is set but not ready. */
export type DomainSendingSet = { view: DomainView; ready: boolean };
export type DomainSendingError = Exclude<SendingError, "not_found">;
/** POST /domains/:id/sending/test: one mail to the person's own address went out. */
export type DomainSendingTested = Extract<Tested, { sent: true }>;
