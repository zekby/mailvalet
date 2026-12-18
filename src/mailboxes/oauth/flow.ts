// Connecting a mailbox by signing in at its provider: the panel asks for the consent page (`startSignIn`), and the provider sends
// the person back to /connect/:provider/callback (`finishSignIn`). What the start was is kept in one sealed, short-lived cookie
// of the person's browser: state, PKCE verifier, provider, address, person, and the mailbox it connects again. Nothing of it is
// in D1 or in an address bar, the consent page's too: the address goes to the provider only as the mail server's login.
import { createAuthorizationURL } from "better-auth/oauth2";
import { open, randomId, seal, sha256, tokenKey } from "../../core/crypto.ts";
import type { Env } from "../../core/env.ts";
import { connectImap } from "../connect.ts";
import type { MailSignIn } from "../providers.ts";
import { callbackOf, signInOf } from "./places.ts";
import { bundleOfCode, type CodeRefusal } from "./tokens.ts";

export const CONNECT_SECONDS = 600;
const CONTEXT = "mailbox-connect";

/** The cookie's name: a `__Host-` cookie needs HTTPS, so a copy on http://localhost uses the plain name. */
export const connectCookie = (env: Env): string => (new URL(env.PUBLIC_URL).protocol === "https:" ? "__Host-mv_connect" : "mv_connect");

/** Whose sign-in it is, for which address, and the id of that person's mailbox of this address it connects again (null: a new one). */
export type Starter = { userId: string; address: string; mailboxId: string | null };
type Started = Starter & { state: string; verifier: string; provider: MailSignIn; until: number };

/** The consent page to send the person to, and the sealed start for the cookie. Null while the provider is off here. */
export async function startSignIn(env: Env, provider: MailSignIn, starter: Starter, now: number): Promise<{ url: string; cookie: string } | null> {
	const sign = signInOf(env, provider);
	if (!sign) return null;
	const started: Started = { ...starter, state: randomId(), verifier: randomId(), provider, until: now + CONNECT_SECONDS };
	const url = await createAuthorizationURL({
		id: provider,
		options: sign.client,
		authorizationEndpoint: sign.place.authorize,
		redirectURI: callbackOf(env, provider),
		state: started.state,
		codeVerifier: started.verifier,
		scopes: [...sign.place.scopes],
		additionalParams: sign.place.extra,
	});
	return { url: url.href, cookie: await seal(await tokenKey(env.TOKEN_KEY), JSON.stringify(started), CONTEXT) };
}

async function startedOf(env: Env, cookie: string | undefined): Promise<Started | null> {
	if (!cookie) return null;
	try {
		return JSON.parse(await open(await tokenKey(env.TOKEN_KEY), cookie, CONTEXT)) as Started;
	} catch {
		return null;
	}
}

/** Equal texts, compared through their hashes so the time taken tells nothing of where they differ. */
const same = async (one: string, other: string): Promise<boolean> => (await sha256(one)) === (await sha256(other));

/** `admin_consent`: the person's organization must approve the app first. `wrong_tenant`: its organization does not let this account use the app. */
export type SignInRefusal = CodeRefusal | "admin_consent" | "wrong_tenant" | "wrong_account" | "no_smtp" | "too_many" | "taken";
/** `description`: the provider's `error_description`, read only to choose a refusal, never kept, logged or passed on. */
export type Answered = { code?: string | undefined; state?: string | undefined; error?: string | undefined; description?: string | undefined };

/** Microsoft Entra's reasons, by the AADSTS code its description starts with: an admin of the person's organization must consent first. */
const ADMIN_CONSENT = /\bAADSTS(?:65001|90094|900941)\b/;
/** The account is of another organization than the app takes, or the organization did not assign the app to it. */
const WRONG_TENANT = /\bAADSTS(?:50020|50105)\b/;
const CONSENT_ERRORS = new Set(["admin_consent_required", "consent_required"]);
/** The code is at the start: no more of the provider's text is read. */
const DESCRIPTION_READ = 200;

/** What a provider's error answer means for the person. */
export function refusalOf(error: string, description: string | undefined): "denied" | "admin_consent" | "wrong_tenant" {
	const said = (description ?? "").slice(0, DESCRIPTION_READ);
	if (WRONG_TENANT.test(said)) return "wrong_tenant";
	return ADMIN_CONSENT.test(said) || CONSENT_ERRORS.has(error) ? "admin_consent" : "denied";
}

/**
 * The provider's answer, checked against the start this browser holds, traded for tokens, and tried at the provider's IMAP and
 * SMTP servers with the address the person typed before the mailbox is kept. The sign-in proves only the account the person
 * approved with: a mail server that refuses its token for this address means another account was chosen.
 */
export async function finishSignIn(env: Env, provider: MailSignIn, userId: string, answered: Answered, cookie: string | undefined, now: number): Promise<{ id: string } | { error: SignInRefusal }> {
	const started = await startedOf(env, cookie);
	const sign = signInOf(env, provider);
	if (!sign || !started || started.until <= now || started.provider !== provider || started.userId !== userId || !answered.state || !(await same(answered.state, started.state))) return { error: "expired" };
	if (answered.error) return { error: refusalOf(answered.error, answered.description) };
	if (!answered.code) return { error: "denied" };
	const bundle = await bundleOfCode(provider, sign, answered.code, started.verifier, callbackOf(env, provider), now);
	if (typeof bundle === "string") return { error: bundle };
	const who = { userId, address: started.address, username: started.address, name: started.address, replaces: started.mailboxId };
	const signing = { secret: { token: async () => bundle.access }, kept: JSON.stringify(bundle), auth: provider, keepsSent: sign.place.keepsSent };
	const connected = await connectImap(env, who, signing, { imap: sign.place.imapHost, smtp: [...sign.place.smtp], local: false }, now);
	if ("id" in connected) return connected;
	if (connected.error === "refused") return { error: "wrong_account" };
	return { error: connected.error === "no_smtp" || connected.error === "too_many" || connected.error === "taken" ? connected.error : "unreachable" };
}
