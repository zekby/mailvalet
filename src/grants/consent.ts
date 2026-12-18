// The person's answer on /consent (src/pages/consent.tsx), during an agent's MCP sign-in: better-auth's consent and the agent's grants.
import type { Env } from "../core/env.ts";
import { count } from "../core/metrics.ts";
import { endEmptySignIn, type Grant, grantedMailboxes, setGrants } from "./store.ts";

/** better-auth's oauth2Consent for the request being answered; `url` is where the agent's browser goes next. */
export type Consent = (accept: boolean) => Promise<{ url: string }>;

/**
 * Where the browser goes after the person's answer. `grants` null is a no, which changes no grant. A yes to no mailbox takes the
 * agent's grants and sign-in away. Any other yes records better-auth's consent first, so a consent that fails or answers with an
 * error leaves the grants as they were; only a redirect that carries an authorization code lands the grants. When none landed
 * (the mailbox was removed meanwhile), setGrants' batch has ended the sign-in and the agent hears a no.
 */
export async function answerConsent(env: Pick<Env, "DB" | "SIGN_IN_ALLOW" | "INBOX_DOMAINS" | "INBOX_SENDING" | "MAIL_OUT" | "METRICS">, userId: string, clientId: string, grants: Grant[] | null, consent: Consent, now: number): Promise<string> {
	const db = env.DB;
	if (grants === null) return (await consent(false)).url;
	if (grants.length === 0) {
		const no = await consent(false);
		await setGrants(db, userId, clientId, [], now);
		return no.url;
	}
	const yes = await consent(true);
	const params = URL.canParse(yes.url, "http://here") ? new URL(yes.url, "http://here").searchParams : null;
	if (!params?.has("code") || params.has("error")) {
		// The consent better-auth wrote must not outlive a sign-in that did not finish, when no grant stands behind it.
		await endEmptySignIn(db, userId, clientId, now);
		return yes.url;
	}
	await setGrants(db, userId, clientId, grants, now);
	const granted = await grantedMailboxes(env, userId, clientId, now);
	if (granted.length > 0) {
		for (const box of granted) count(env, { event: "grant_set", level: box.level, agent: "oauth" });
		return yes.url;
	}
	return (await consent(false)).url;
}
