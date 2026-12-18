// The tokens of a mailbox that signs in at its provider. One sealed bundle in `secret_enc` holds the refresh token, the access
// token and its end; a refresh replaces the bundle, so no superseded refresh token stays. Nothing here is logged but the provider,
// the provider's error code and an HTTP status: an error's description can name the address.
import { authorizationCodeRequest, refreshAccessTokenRequest } from "better-auth/oauth2";
import { jsonWithin } from "../../core/bounded.ts";
import { open, seal, tokenKey } from "../../core/crypto.ts";
import { type Env, nowSeconds } from "../../core/env.ts";
import { later } from "../../core/later.ts";
import { logFailure } from "../../core/logs.ts";
import { MailServerError } from "../../mail/server.ts";
import type { MailboxAuth, MailSignIn } from "../providers.ts";
import { type Client, type SignInPlace, signInOf } from "./places.ts";

export type Bundle = { refresh: string; access: string; expiresAt: number };

/** A mailbox's sign-in as D1 holds it. `id`: the row that holds the bundle, an agent inbox's landing mailbox (`serverId`). */
export type TokenBox = { id: string; auth: MailSignIn; secretEnc: string; authRevision: string };

const TOKEN_MS = 10_000;
const TOKEN_BYTES = 64_000;
/** An access token this close to its end is refreshed first: one call may hold it for a while. */
const FRESH_SECONDS = 300;
/** When a token answer names no lifetime: the shortest either provider gives. */
const DEFAULT_LIFE_SECONDS = 3_600;
/** The bundles one call works from: its own, then what D1 holds after a refused refresh or a refresh that lost the race. */
const ROUNDS = 2;
/** The provider's client of this copy is wrong or ended: the operator's to fix, never the person's. */
const CLIENT_ERRORS = new Set(["invalid_client", "unauthorized_client"]);

type Answer = { ok: true; access: string; refresh: string | null; life: number; scopes: string[] } | { ok: false; error: string | null };

const words = (value: unknown): string[] => (typeof value === "string" ? value.split(/\s+/).filter(Boolean) : []);

async function askToken(provider: MailSignIn, place: SignInPlace, request: { body: URLSearchParams; headers: Record<string, string> }): Promise<Answer> {
	let response: Response;
	try {
		response = await fetch(place.token, { method: "POST", body: request.body, headers: request.headers, redirect: "manual", signal: AbortSignal.timeout(TOKEN_MS) });
	} catch {
		return { ok: false, error: null };
	}
	const data = await jsonWithin(response, TOKEN_BYTES);
	const read = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
	if (response.ok && typeof read.access_token === "string" && read.access_token) {
		const life = Number(read.expires_in);
		return { ok: true, access: read.access_token, refresh: typeof read.refresh_token === "string" && read.refresh_token ? read.refresh_token : null, life: life > 0 ? life : DEFAULT_LIFE_SECONDS, scopes: words(read.scope) };
	}
	const error = typeof read.error === "string" ? read.error : null;
	if (error && CLIENT_ERRORS.has(error)) logFailure("mail_oauth_client", new Error("mail_oauth_client"), { provider, code: error });
	return { ok: false, error };
}

/** Whether the answer grants every needed scope. A scope may come back without its resource's address. */
const grants = (needed: readonly string[], scopes: readonly string[]): boolean =>
	needed.every((scope) => scopes.some((one) => one.toLowerCase() === scope.toLowerCase() || scope.toLowerCase().endsWith(`/${one.toLowerCase()}`)));

export type CodeRefusal = "denied" | "expired" | "unreachable";

/** The code the provider sent back, traded for tokens. Without a refresh token or the mail scopes, the person did not give enough. */
export async function bundleOfCode(provider: MailSignIn, sign: { place: SignInPlace; client: Client }, code: string, verifier: string, redirectURI: string, now: number): Promise<Bundle | CodeRefusal> {
	const request = await authorizationCodeRequest({ code, codeVerifier: verifier, redirectURI, options: sign.client, tokenEndpoint: sign.place.token });
	const got = await askToken(provider, sign.place, request);
	if (!got.ok) return got.error === "invalid_grant" ? "expired" : "unreachable";
	if (!got.refresh || (got.scopes.length > 0 && !grants(sign.place.needed, got.scopes))) return "denied";
	return { refresh: got.refresh, access: got.access, expiresAt: now + got.life };
}

const opened = async (key: CryptoKey, box: Pick<TokenBox, "id">, sealed: string): Promise<Bundle> => JSON.parse(await open(key, sealed, box.id)) as Bundle;

/** What D1 holds for the mailbox while it is still the connection `box` was read with; null once it was connected again. */
const storedOf = (env: Env, box: TokenBox): Promise<string | null> =>
	env.DB.prepare("SELECT secret_enc AS secretEnc FROM mailbox WHERE id = ?1 AND auth_revision = ?2").bind(box.id, box.authRevision).first<string>("secretEnc");

/**
 * A live access token, always of the bundle `seen` was last told, so a reconnect mark names the bundle whose token was refused. A
 * refresh is written only over the bundle it was made from (compare and swap): of two calls that refresh at once the first write
 * stays, and the other works on from it. A refresh token the provider refuses may only have been turned over by a call beside
 * this one, so D1 is read again before the sign-in is called refused. Nothing is written over a newer connection.
 */
async function accessToken(env: Env, box: TokenBox, sealed: string, seen: (sealed: string) => void): Promise<{ access: string; expiresAt: number }> {
	const sign = signInOf(env, box.auth);
	if (!sign) throw new MailServerError("unreachable", "This copy of Mailvalet no longer signs in at this mailbox's provider.");
	const key = await tokenKey(env.TOKEN_KEY);
	let held = sealed;
	for (let round = 0; round < ROUNDS; round += 1) {
		const bundle = await opened(key, box, held);
		const now = nowSeconds();
		if (bundle.expiresAt - FRESH_SECONDS > now) return { access: bundle.access, expiresAt: bundle.expiresAt };
		const request = await refreshAccessTokenRequest({ refreshToken: bundle.refresh, options: sign.client, tokenEndpoint: sign.place.token });
		const got = await askToken(box.auth, sign.place, request);
		if (got.ok) {
			const next: Bundle = { refresh: got.refresh ?? bundle.refresh, access: got.access, expiresAt: now + got.life };
			const written = await seal(key, JSON.stringify(next), box.id);
			// The bundle it was made from works, so a reconnect mark made against it by a call whose refresh lost the race is lifted.
			const swapped = await env.DB.prepare("UPDATE mailbox SET secret_enc = ?4, error = NULL WHERE id = ?1 AND auth_revision = ?2 AND secret_enc = ?3 RETURNING id")
				.bind(box.id, box.authRevision, held, written)
				.first();
			if (swapped) {
				seen(written);
				return { access: next.access, expiresAt: next.expiresAt };
			}
		} else if (got.error !== "invalid_grant") {
			throw new MailServerError("unreachable", "The mail provider did not give a sign-in token.");
		}
		const stored = await storedOf(env, box);
		if (!stored) throw new MailServerError("unreachable", "The mailbox was connected again or removed during this call. Try again.");
		// Only a refused refresh finds its own bundle still there: a lost race always finds the winner's.
		if (stored === held) throw new MailServerError("refused", "The mail provider no longer takes this mailbox's sign-in.");
		held = stored;
		seen(held);
	}
	throw new MailServerError("unreachable", "The mailbox's sign-in changed again and again during this call. Try again.");
}

/**
 * Access tokens for one piece of work: refreshed at most once while the work lasts, however many lines sign in. `onSealed` is
 * told each bundle the work goes on from, a refused one too, so a reconnect mark names the bundle that was refused.
 */
export function tokenSource(env: Env, box: TokenBox, onSealed: (sealed: string) => void = () => undefined): () => Promise<string> {
	let sealed = box.secretEnc;
	const seen = (next: string) => {
		sealed = next;
		onSealed(next);
	};
	let held: Promise<{ access: string; expiresAt: number }> | null = null;
	return async () => {
		const known = held ? await held.catch(() => null) : null;
		if (known && known.expiresAt - FRESH_SECONDS > nowSeconds()) return known.access;
		held = accessToken(env, box, sealed, seen);
		return (await held).access;
	};
}

/**
 * Takes back a removed mailbox's grant at a provider that can, unless another mailbox still holds the same account's sign-in: the
 * provider ends every token of the account and client together. Runs after the answer; a failure is logged and otherwise ignored.
 */
export async function forgetSignIn(env: Env, gone: { id: string; auth: MailboxAuth; username: string; secretEnc: string }): Promise<void> {
	if (gone.auth === "password") return;
	const sign = signInOf(env, gone.auth);
	if (!sign?.place.revoke) return;
	const shared = await env.DB.prepare("SELECT 1 AS one FROM mailbox WHERE auth = ?1 AND username = ?2 COLLATE NOCASE LIMIT 1").bind(gone.auth, gone.username).first();
	if (shared) return;
	const revoke = sign.place.revoke;
	const work = async () => {
		const bundle = await opened(await tokenKey(env.TOKEN_KEY), gone, gone.secretEnc);
		const response = await fetch(revoke, { method: "POST", body: new URLSearchParams({ token: bundle.refresh }), redirect: "manual", signal: AbortSignal.timeout(TOKEN_MS) });
		await response.body?.cancel().catch(() => undefined);
		if (!response.ok) logFailure("mail_oauth_revoke_refused", new Error("mail_oauth_revoke_refused"), { provider: gone.auth, status: response.status });
	};
	await later(work().catch((error: unknown) => logFailure("mail_oauth_revoke_failed", error, { provider: gone.auth })));
}
