// A stand-in for the providers' token and revoke addresses (src/mailboxes/oauth/places.ts), put in place of fetch for one test, and a
// mailbox signed in at a provider.
import { open, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import type { Bundle } from "../mailboxes/oauth/tokens.ts";
import type { MailSignIn } from "../mailboxes/providers.ts";
import { mailboxOf, saveMailbox } from "../mailboxes/store.ts";
import { addUser, createD1 } from "./d1.ts";
import { NOW, testEnv, USER } from "./mcp.ts";

export type TokenCall = { url: string; form: URLSearchParams };
/** What the token address answers next: a status and a JSON body. */
export type TokenReply = { status: number; body: Record<string, unknown> };

export type FakeProvider = {
	calls: TokenCall[];
	/** Answers, in order; the last one repeats. */
	replies: TokenReply[];
	/** The status the revoke address answers. */
	revokeStatus: number;
	restore: () => void;
};

export const tokens = (access: string, refresh?: string, scope?: string): TokenReply => ({
	status: 200,
	body: { access_token: access, token_type: "Bearer", expires_in: 3600, ...(refresh ? { refresh_token: refresh } : {}), ...(scope ? { scope } : {}) },
});
export const refusedWith = (error: string): TokenReply => ({ status: 400, body: { error, error_description: "AADSTS: user me@example.com" } });

export function fakeProvider(replies: TokenReply[] = []): FakeProvider {
	const real = globalThis.fetch;
	const fake: FakeProvider = { calls: [], replies, revokeStatus: 200, restore: () => (globalThis.fetch = real) };
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = input instanceof Request ? input.url : String(input);
		fake.calls.push({ url, form: new URLSearchParams(String(init.body ?? "")) });
		if (url.endsWith("/revoke")) return new Response(null, { status: fake.revokeStatus });
		const reply = fake.replies.length > 1 ? (fake.replies.shift() as TokenReply) : fake.replies[0];
		return Response.json(reply?.body ?? {}, { status: reply?.status ?? 500 });
	}) as typeof fetch;
	return fake;
}

export const MAIL_CLIENTS: Partial<Env> = { MICROSOFT_MAIL_CLIENT_ID: "ms-id", MICROSOFT_MAIL_CLIENT_SECRET: "ms-secret", GOOGLE_MAIL_CLIENT_ID: "g-id", GOOGLE_MAIL_CLIENT_SECRET: "g-secret" };
export const ME = "me@example.com";
export const HOUR = 3600;

/** A person with one mailbox of `ME` signed in at `auth` with `bundle`, on Microsoft's IMAP and SMTP hosts. */
export async function connected(auth: MailSignIn, bundle: Bundle, userId = USER) {
	const db = createD1();
	addUser(db, userId);
	const env = testEnv(db, MAIL_CLIENTS);
	const saved = await saveMailbox(env, { userId, address: ME, name: ME, username: ME, secret: JSON.stringify(bundle), auth }, { kind: "imap", imapHost: "outlook.office365.com", smtp: { host: "smtp.office365.com", port: 587, secure: false } }, NOW);
	const box = await mailboxOf(db, userId, "id" in saved ? saved.id : "");
	if (!box || box.auth === "password") throw new Error("not saved");
	return { db, env, box: { ...box, auth: box.auth } };
}

/** The token bundle D1 holds for the mailbox, opened. */
export const heldBundle = async (env: Env, id: string): Promise<Bundle> => {
	const sealed = (await env.DB.prepare("SELECT secret_enc FROM mailbox WHERE id = ?1").bind(id).first<string>("secret_enc")) ?? "";
	return JSON.parse(await open(await tokenKey(env.TOKEN_KEY), sealed, id)) as Bundle;
};
