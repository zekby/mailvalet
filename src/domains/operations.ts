// What was done with a domain and how it ended (`domain_operation`): its DNS checks, its provider and carrier set, a carrier the
// sender's server turned down, a setup in the person's own Cloudflare. Codes only, never what DNS, a server or Cloudflare said.
// The person reads the newest in the panel.
import { randomId } from "../core/crypto.ts";
import type { CarrierKind } from "./names.ts";

/** What each record is of. */
export type OperationKind = "check" | "provider" | "sending" | "cloudflare";
export const REVISION_BYTES = 12;

export async function record(db: D1Database, domainId: string, kind: OperationKind, outcome: string, now: number): Promise<void> {
	await db.prepare("INSERT INTO domain_operation (domain_id, kind, outcome, at) VALUES (?1, ?2, ?3, ?4)").bind(domainId, kind, outcome, now).run();
}

/**
 * The domain's own SMTP server or Resend account turned its login or key down at a send: sending stops until the person sets the
 * carrier again, so no agent keeps trying a password that no longer works.
 */
export async function sendingRefused(db: D1Database, domainId: string, carrier: Exclude<CarrierKind, "cloudflare">, sealed: string, now: number): Promise<void> {
	const stopped = await db
		.prepare("UPDATE inbox_domain SET sending = 'off', revision = ?2 WHERE id = ?1 AND sending = 'ready' AND carrier = ?3 AND carrier_enc = ?4 RETURNING id")
		.bind(domainId, randomId(REVISION_BYTES), carrier, sealed)
		.first();
	if (stopped) await record(db, domainId, "sending", "refused", now);
}
