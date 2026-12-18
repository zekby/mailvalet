import { afterEach, expect, spyOn, test } from "bun:test";
import { open, seal, tokenKey } from "../../core/crypto.ts";
import { type Env, nowSeconds } from "../../core/env.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import { NOW, testEnv, USER } from "../../testing/mcp.ts";
import { type FakeProvider, fakeProvider, refusedWith, tokens } from "../../testing/oauth.ts";
import type { MailSignIn } from "../providers.ts";
import { mailboxOf, markMailbox, saveMailbox } from "../store.ts";
import { type Bundle, forgetSignIn, tokenSource } from "./tokens.ts";

const CLIENTS: Partial<Env> = { MICROSOFT_MAIL_CLIENT_ID: "ms-id", MICROSOFT_MAIL_CLIENT_SECRET: "ms-secret", GOOGLE_MAIL_CLIENT_ID: "g-id", GOOGLE_MAIL_CLIENT_SECRET: "g-secret" };
const ME = "me@example.com";
const HOUR = 3600;

let provider: FakeProvider | null = null;
afterEach(() => provider?.restore());

async function connected(auth: MailSignIn, bundle: Bundle, userId = USER) {
	const db = createD1();
	addUser(db, userId);
	const env = testEnv(db, CLIENTS);
	const saved = await saveMailbox(env, { userId, address: ME, name: ME, username: ME, secret: JSON.stringify(bundle), auth }, { kind: "imap", imapHost: "outlook.office365.com", smtp: { host: "smtp.office365.com", port: 587, secure: false } }, NOW);
	const box = await mailboxOf(db, userId, "id" in saved ? saved.id : "");
	if (!box || box.auth === "password") throw new Error("not saved");
	return { db, env, box: { ...box, auth: box.auth } };
}

const heldBundle = async (env: Env, id: string): Promise<Bundle> => {
	const sealed = (await env.DB.prepare("SELECT secret_enc FROM mailbox WHERE id = ?1").bind(id).first<string>("secret_enc")) ?? "";
	return JSON.parse(await open(await tokenKey(env.TOKEN_KEY), sealed, id)) as Bundle;
};

test("a live access token is used as it is, and the refresh token never leaves D1 unsealed", async () => {
	provider = fakeProvider([tokens("unused")]);
	const { env, box, db } = await connected("microsoft", { refresh: "refresh-secret-token-1", access: "a1", expiresAt: nowSeconds() + HOUR });
	expect(await tokenSource(env, box)()).toBe("a1");
	expect(provider.calls).toHaveLength(0);
	const row = db.sqlite.prepare("SELECT * FROM mailbox").get() as Record<string, unknown>;
	expect(JSON.stringify(row)).not.toContain("refresh-secret-token-1");
	expect(row.auth).toBe("microsoft");
});

test("an ending token is refreshed once per piece of work, and a turned-over refresh token replaces the old one", async () => {
	provider = fakeProvider([tokens("a2", "r2")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() + 60 });
	const token = tokenSource(env, box);
	expect(await token()).toBe("a2");
	expect(await token()).toBe("a2");
	expect(provider.calls).toHaveLength(1);
	expect(provider.calls[0]?.url).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
	expect(provider.calls[0]?.form.get("refresh_token")).toBe("r1");
	expect(provider.calls[0]?.form.get("client_secret")).toBe("ms-secret");
	expect(await heldBundle(env, box.id)).toMatchObject({ refresh: "r2", access: "a2" });
	expect((await mailboxOf(env.DB, USER, box.id))?.authRevision).toBe(box.authRevision);
});

test("a refused refresh token is a refused sign-in, and the reconnect mark waits for the same connection", async () => {
	provider = fakeProvider([refusedWith("invalid_grant")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	await expect(tokenSource(env, box)()).rejects.toMatchObject({ fault: "refused" });
	expect(await markMailbox(env.DB, box)).toBe(true);
});

test("a refresh token turned over by a call beside this one is not taken for a refusal", async () => {
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	// Another call refreshed first: D1 holds its bundle, and the provider refuses r1 from now on.
	const theirs = await seal(await tokenKey(env.TOKEN_KEY), JSON.stringify({ refresh: "r2", access: "a2", expiresAt: nowSeconds() + HOUR }), box.id);
	await env.DB.prepare("UPDATE mailbox SET secret_enc = ?2 WHERE id = ?1").bind(box.id, theirs).run();
	provider = fakeProvider([refusedWith("invalid_grant")]);
	expect(await tokenSource(env, box)()).toBe("a2");
	expect(provider.calls).toHaveLength(1);
	expect((await mailboxOf(env.DB, USER, box.id))?.error).toBeNull();
});

test("a refresh after the person connected again fails the call and writes nothing over the new connection", async () => {
	provider = fakeProvider([tokens("a2", "r2")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	await env.DB.prepare("UPDATE mailbox SET auth_revision = 'newer' WHERE id = ?1").bind(box.id).run();
	const seen: string[] = [];
	await expect(tokenSource(env, box, (sealed) => seen.push(sealed))()).rejects.toMatchObject({ fault: "unreachable" });
	expect(seen).toEqual([]);
	expect(await heldBundle(env, box.id)).toMatchObject({ refresh: "r1" });
	expect(await markMailbox(env.DB, box)).toBe(false);
	expect((await mailboxOf(env.DB, USER, box.id))?.error).toBeNull();
});

test("a wrong client of this copy fails the call without marking the mailbox, and logs no words of the provider", async () => {
	provider = fakeProvider([refusedWith("invalid_client")]);
	const logged = spyOn(console, "error").mockImplementation(() => {});
	try {
		const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
		await expect(tokenSource(env, box)()).rejects.toMatchObject({ fault: "unreachable" });
		expect(JSON.stringify(logged.mock.calls)).toContain("invalid_client");
		expect(JSON.stringify(logged.mock.calls)).not.toContain(ME);
	} finally {
		logged.mockRestore();
	}
});

test("a bundle copied onto another mailbox does not open", async () => {
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() + HOUR });
	await expect(tokenSource(env, { ...box, id: "another" })()).rejects.toThrow();
});

test("removing a mailbox takes back its provider sign-in only where nobody else holds the same account's", async () => {
	provider = fakeProvider();
	const google = await connected("google", { refresh: "r1", access: "a1", expiresAt: nowSeconds() + HOUR });
	await google.env.DB.prepare("DELETE FROM mailbox WHERE id = ?1").bind(google.box.id).run();
	await forgetSignIn(google.env, google.box);
	expect(provider.calls.map((call) => [call.url, call.form.get("token")])).toEqual([["https://oauth2.googleapis.com/revoke", "r1"]]);

	const shared = await connected("google", { refresh: "r1", access: "a1", expiresAt: nowSeconds() + HOUR });
	await forgetSignIn(shared.env, shared.box);
	const microsoft = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() + HOUR });
	await microsoft.env.DB.prepare("DELETE FROM mailbox").run();
	await forgetSignIn(microsoft.env, microsoft.box);
	expect(provider.calls).toHaveLength(1);
});

test("of two refreshes at once the first write stays, and the second call works on from it", async () => {
	provider = fakeProvider([tokens("a2", "r2"), tokens("a3", "r3")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	const seen: string[] = [];
	expect(await tokenSource(env, box)()).toBe("a2");
	const first = (await mailboxOf(env.DB, USER, box.id))?.secretEnc ?? "";
	// This call read the mailbox before the first refresh was written.
	expect(await tokenSource(env, box, (sealed) => seen.push(sealed))()).toBe("a2");
	expect(provider.calls).toHaveLength(2);
	expect(await heldBundle(env, box.id)).toMatchObject({ refresh: "r2", access: "a2" });
	expect(seen).toEqual([first]);
});

test("a call whose refresh lost the race never signs in with its own token, so a refusal of that token marks no healthy mailbox", async () => {
	provider = fakeProvider([tokens("a2", "r2"), tokens("a3", "r3")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	const loser = { ...box };
	expect(await tokenSource(env, box)()).toBe("a2");
	const winner = (await mailboxOf(env.DB, USER, box.id))?.secretEnc ?? "";
	// The loser's own a3 never reaches a mail server: the token it signs in with and the bundle a mark would name are both the winner's.
	expect(await tokenSource(env, loser, (sealed) => (loser.secretEnc = sealed))()).toBe("a2");
	expect(loser.secretEnc).toBe(winner);
	expect(await mailboxOf(env.DB, USER, box.id)).toMatchObject({ secretEnc: winner, error: null });
	// Had it signed in with a3 and been refused, the mark it makes against the bundle it read first would leave the winner healthy.
	expect(await markMailbox(env.DB, box)).toBe(false);
});

test("a reconnect mark names the bundle the work last held: a newer one in D1 stays healthy", async () => {
	provider = fakeProvider([tokens("a2", "r2")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	const stale = { ...box };
	const work = { ...box };
	expect(await tokenSource(env, work, (sealed) => (work.secretEnc = sealed))()).toBe("a2");
	expect(work.secretEnc === box.secretEnc).toBe(false);
	// A call that read the mailbox before the refresh, and whose own refresh lost the race, marks nothing.
	expect(await markMailbox(env.DB, stale)).toBe(false);
	// The work whose mail server then refused the fresh token does mark it.
	expect(await markMailbox(env.DB, work)).toBe(true);
});

test("a refresh from the bundle a losing call marked lifts the mark", async () => {
	provider = fakeProvider([tokens("a2", "r2")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	expect(await markMailbox(env.DB, box)).toBe(true);
	expect(await tokenSource(env, box)()).toBe("a2");
	expect((await mailboxOf(env.DB, USER, box.id))?.error).toBeNull();
});

test("a revoke the provider refuses is logged with its status, never with the token or the address", async () => {
	provider = fakeProvider();
	provider.revokeStatus = 400;
	const logged = spyOn(console, "error").mockImplementation(() => {});
	try {
		const google = await connected("google", { refresh: "refresh-secret-token-9", access: "access-secret-token-9", expiresAt: nowSeconds() + HOUR });
		await google.env.DB.prepare("DELETE FROM mailbox WHERE id = ?1").bind(google.box.id).run();
		await forgetSignIn(google.env, google.box);
		const said = JSON.stringify(logged.mock.calls);
		expect(said).toContain("mail_oauth_revoke_refused");
		expect(said).toContain('\\"status\\":400');
		expect(said).not.toContain("refresh-secret-token-9");
		expect(said).not.toContain(ME);
	} finally {
		logged.mockRestore();
	}
});

test("whether another mailbox holds a sign-in is looked up by index", async () => {
	const { db } = await connected("google", { refresh: "r1", access: "a1", expiresAt: nowSeconds() + HOUR });
	const plan = db.sqlite.prepare("EXPLAIN QUERY PLAN SELECT 1 AS one FROM mailbox WHERE auth = ?1 AND username = ?2 COLLATE NOCASE LIMIT 1").all("google", "Me@Example.com");
	expect(JSON.stringify(plan)).toContain("mailbox_sign_in");
});
