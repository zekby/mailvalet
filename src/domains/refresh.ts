// A check's look at the person's Resend account (README.md, Providers and Carriers): Resend is asked to verify a domain it has not
// verified, the records it asks for are kept, and a Resend carrier's sending turns ready once Resend sends for the domain. A
// provider and a carrier on the same Resend domain ask once. Best effort: Resend refusing or failing never fails the DNS check.
import { randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { type DnsRecord, openCarrier, openProvider, sealCarrier, sealProvider } from "./config.ts";
import { REVISION_BYTES } from "./operations.ts";
import { ProviderError, type ResendDomain, resendState } from "./resend.ts";

/** A domain as a refresh reads it: `Stored` of check.ts. */
export type Refreshed = { id: string; name: string; sealed: string | null; carrierSealed: string | null };
type RefreshEnv = Pick<Env, "DB" | "TOKEN_KEY">;

const same = (kept: readonly DnsRecord[], found: readonly DnsRecord[]): boolean => JSON.stringify(kept) === JSON.stringify(found);

export async function refreshResend(env: RefreshEnv, row: Refreshed): Promise<void> {
	const [provider, carrier] = await Promise.all([openProvider(env, row.id, row.sealed), openCarrier(env, row.id, row.carrierSealed)]);
	const asked = new Map<string, Promise<ResendDomain | null>>();
	const stateOf = (key: string, domainId: string): Promise<ResendDomain | null> => {
		const cacheKey = `${key}:${domainId}`;
		const known = asked.get(cacheKey);
		if (known) return known;
		const found = resendState(key, domainId, row.name).catch((error: unknown) => {
			if (!(error instanceof ProviderError)) logFailure("resend_check_failed", error);
			return null;
		});
		asked.set(cacheKey, found);
		return found;
	};
	const db = env.DB;
	const revision = randomId(REVISION_BYTES);
	const steps: D1PreparedStatement[] = [];
	if (provider?.kind === "resend") {
		const found = await stateOf(provider.key, provider.domainId);
		if (found && !same(provider.records, found.records)) {
			const sealed = await sealProvider(env, row.id, { ...provider, records: found.records });
			steps.push(db.prepare("UPDATE inbox_domain SET config_enc = ?2, revision = ?4 WHERE id = ?1 AND provider = 'resend' AND config_enc = ?3").bind(row.id, sealed, row.sealed, revision));
		}
	}
	if (carrier?.kind === "resend") {
		const found = await stateOf(carrier.key, carrier.domainId);
		if (found) {
			const next = !same(carrier.records, found.records) ? await sealCarrier(env, row.id, { ...carrier, records: found.records }) : null;
			// Only ever on: a send Resend turns down stops it (operations.ts), and a record Resend checks again reads pending a while.
			if (next || found.sends) {
				steps.push(
					db
						.prepare(
							`UPDATE inbox_domain SET carrier_enc = coalesce(?2, carrier_enc), sending = CASE WHEN ?3 = 1 AND sending = 'off' THEN 'ready' ELSE sending END, revision = ?5
							 WHERE id = ?1 AND carrier = 'resend' AND carrier_enc = ?4 AND (?2 IS NOT NULL OR sending = 'off')`,
						)
						.bind(row.id, next, found.sends ? 1 : 0, row.carrierSealed, revision),
				);
			}
		}
	}
	if (steps.length > 0) await db.batch(steps);
}
