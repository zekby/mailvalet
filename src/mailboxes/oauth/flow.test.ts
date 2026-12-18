import { afterAll, afterEach, expect, mock, test } from "bun:test";
import type { Env } from "../../core/env.ts";
import type { ImapLogin } from "../../imap/login.ts";
import * as imap from "../../imap/server.ts";
import { rememberDraft } from "../../mail/drafts.ts";
import { MailServerError } from "../../mail/server.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import { NOW, testEnv, USER } from "../../testing/mcp.ts";
import { type FakeProvider, fakeProvider, refusedWith, tokens } from "../../testing/oauth.ts";
import { mailboxOf, mailboxesOf, type NewMailbox, type Place, saveMailbox } from "../store.ts";
import { finishSignIn, startSignIn } from "./flow.ts";

const CLIENTS: Partial<Env> = { MICROSOFT_MAIL_CLIENT_ID: "ms-id", MICROSOFT_MAIL_CLIENT_SECRET: "ms-secret", GOOGLE_MAIL_CLIENT_ID: "g-id", GOOGLE_MAIL_CLIENT_SECRET: "g-secret" };
const ME = "me@example.com";
const MAIL_SCOPES = "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send";

/** The logins the IMAP and SMTP checks were given, and the token each signed in with. */
const signedIn: { login: ImapLogin; token: string; at: "read" | "send" }[] = [];
/** The account the stand-in mail server takes tokens for. */
let account = ME;
const tokenOf = async (login: ImapLogin): Promise<string> => ("token" in login.secret ? login.secret.token() : "");
const check = (at: "read" | "send") => async (login: ImapLogin) => {
	signedIn.push({ login, token: await tokenOf(login), at });
	if (login.user !== account) throw new MailServerError("refused", "The mail server did not take the app password or sign-in.");
};
mock.module("../../imap/server.ts", () => ({ ...imap, checkReading: check("read"), checkSending: check("send") }));
afterAll(() => mock.module("../../imap/server.ts", () => imap));

let provider: FakeProvider | null = null;
afterEach(() => {
	provider?.restore();
	signedIn.length = 0;
	account = ME;
});

function world() {
	const db = createD1();
	addUser(db, USER);
	addUser(db, "u2");
	return { db, env: testEnv(db, CLIENTS) };
}

/** The id of a mailbox saved for a test. */
async function saved(env: Env, box: NewMailbox, place: Place): Promise<string> {
	const done = await saveMailbox(env, box, place, NOW);
	if (!("id" in done)) throw new Error(`not saved: ${done.error}`);
	return done.id;
}

async function started(env: Env, provider: "google" | "microsoft" = "microsoft", userId = USER, mailboxId: string | null = null) {
	const start = await startSignIn(env, provider, { userId, address: ME, mailboxId }, NOW);
	if (!start) throw new Error("off");
	return { ...start, state: new URL(start.url).searchParams.get("state") ?? "" };
}

test("the consent page asks for mail access with PKCE and this copy's own callback, and names no address", async () => {
	const { env } = world();
	const start = await started(env);
	const url = new URL(start.url);
	expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
	expect(url.searchParams.get("client_id")).toBe("ms-id");
	expect(url.searchParams.get("redirect_uri")).toBe("https://mailvalet.test/connect/microsoft/callback");
	expect(url.searchParams.get("scope")).toBe(`${MAIL_SCOPES} offline_access`);
	expect(url.searchParams.get("code_challenge_method")).toBe("S256");
	// Microsoft refuses login_hint beside prompt=select_account, and a hint puts the address in the browser's history.
	expect(url.searchParams.get("prompt")).toBe("select_account");
	expect(url.searchParams.has("login_hint")).toBe(false);
	expect(decodeURIComponent(start.url)).not.toContain(ME);
	expect(new URL((await started(env, "google")).url).searchParams.has("login_hint")).toBe(false);
	expect(start.cookie).not.toContain(ME);
	expect(await startSignIn(testEnv(createD1()), "google", { userId: USER, address: ME, mailboxId: null }, NOW)).toBeNull();
});

test("an answer that is not this browser's start, or comes too late, keeps nothing and asks the provider nothing", async () => {
	const { env, db } = world();
	provider = fakeProvider([tokens("a1", "refresh-secret-token-1", MAIL_SCOPES)]);
	const start = await started(env);
	const code = { code: "c1", state: start.state };
	expect(await finishSignIn(env, "microsoft", USER, code, undefined, NOW)).toEqual({ error: "expired" });
	expect(await finishSignIn(env, "microsoft", USER, { ...code, state: "forged" }, start.cookie, NOW)).toEqual({ error: "expired" });
	expect(await finishSignIn(env, "microsoft", "u2", code, start.cookie, NOW)).toEqual({ error: "expired" });
	expect(await finishSignIn(env, "google", USER, code, start.cookie, NOW)).toEqual({ error: "expired" });
	expect(await finishSignIn(env, "microsoft", USER, code, start.cookie, NOW + 601)).toEqual({ error: "expired" });
	expect(await finishSignIn(env, "microsoft", USER, { state: start.state, error: "access_denied" }, start.cookie, NOW)).toEqual({ error: "denied" });
	expect(provider.calls).toHaveLength(0);
	expect(await mailboxesOf(db, USER)).toHaveLength(0);
});

test("a consent without offline access or without the mail scopes keeps nothing", async () => {
	const { env, db } = world();
	const start = await started(env);
	provider = fakeProvider([tokens("a1", undefined, MAIL_SCOPES)]);
	expect(await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ error: "denied" });
	provider.replies = [tokens("a1", "r1", "https://outlook.office.com/IMAP.AccessAsUser.All")];
	expect(await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ error: "denied" });
	provider.replies = [refusedWith("invalid_grant")];
	expect(await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ error: "expired" });
	expect(signedIn).toHaveLength(0);
	expect(await mailboxesOf(db, USER)).toHaveLength(0);
});

test("a sign-in is tried at the provider's own servers for the typed address, then kept; connecting again keeps the mailbox", async () => {
	const { env, db } = world();
	const start = await started(env);
	provider = fakeProvider([tokens("a1", "refresh-secret-token-1", MAIL_SCOPES)]);
	const done = await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW);
	if (!("id" in done)) throw new Error(`expected mailbox id, got ${done.error}`);
	const { id } = done;
	expect(typeof id).toBe("string");
	expect(id.length).toBeGreaterThan(0);
	const sent = provider.calls[0];
	expect(sent?.url).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
	expect(sent?.form.get("code_verifier")?.length).toBeGreaterThan(40);
	expect(sent?.form.get("redirect_uri")).toBe("https://mailvalet.test/connect/microsoft/callback");
	expect(signedIn.map((one) => [one.at, one.login.host, one.login.smtp.host, one.login.user, one.token])).toEqual([
		["read", "outlook.office365.com", "smtp.office365.com", ME, "a1"],
		["send", "outlook.office365.com", "smtp.office365.com", ME, "a1"],
	]);
	const box = await mailboxOf(db, USER, id);
	expect(box).toMatchObject({ auth: "microsoft", kind: "imap", sessionUrl: "imaps://outlook.office365.com", smtpUrl: "smtp://smtp.office365.com:587", username: ME });
	expect(box?.secretEnc).not.toContain("refresh-secret-token-1");

	const again = await started(env);
	provider.replies = [tokens("a2", "r2", MAIL_SCOPES)];
	expect(await finishSignIn(env, "microsoft", USER, { code: "c2", state: again.state }, again.cookie, NOW)).toEqual({ id });
	expect((await mailboxOf(db, USER, id))?.authRevision).not.toBe(box?.authRevision);
});

test("a token for another account than the typed address is refused by the mail server and kept nowhere", async () => {
	const { env, db } = world();
	account = "someone-else@example.com";
	const start = await started(env, "google");
	provider = fakeProvider([tokens("a1", "r1", "https://mail.google.com/")]);
	expect(await finishSignIn(env, "google", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ error: "wrong_account" });
	expect(await mailboxesOf(db, USER)).toHaveLength(0);
	// A failed connect discards the tokens here; nothing is taken back at the provider.
	expect(provider.calls.map((call) => call.url)).toEqual(["https://oauth2.googleapis.com/token"]);
});

test("reconnecting a mailbox by sign-in moves it from its app password and other server, keeping its id and grants", async () => {
	const { env, db } = world();
	const imapPlace = { kind: "imap" as const, imapHost: "imap-mail.outlook.com", smtp: { host: "smtp-mail.outlook.com", port: 587, secure: false } };
	const id = await saved(env, { userId: USER, address: ME, name: ME, username: "me-login", secret: "app-password-of-mine" }, imapPlace);
	const other = await saved(env, { userId: "u2", address: ME, name: ME, username: "me-login", secret: "app-password-of-theirs" }, imapPlace);
	db.sqlite.exec(`INSERT INTO "grant" (user_id, client_id, mailbox_id, level, created_at, revision) VALUES ('${USER}', 'agent-1', '${id}', 'read', ${NOW}, 'rev-1')`);
	db.sqlite.exec(`INSERT INTO draft (mailbox_id, email_id, user_id, client_id, created_at) VALUES ('${id}', 'old-1', '${USER}', 'agent-1', ${NOW})`);
	db.sqlite.exec(`INSERT INTO ask (id, user_id, client_id, mailbox_id, email_id, state, created_at, expires_at) VALUES ('ask-1', '${USER}', 'agent-1', '${id}', 'old-1', 'waiting', ${NOW}, ${NOW + 600})`);
	db.sqlite.exec(`INSERT INTO watch (mailbox_id, folder_id, cursor) VALUES ('${id}', 'INBOX', '7')`);
	const before = await mailboxOf(db, USER, id);

	const start = await started(env, "microsoft", USER, id);
	provider = fakeProvider([tokens("a1", "refresh-secret-token-1", MAIL_SCOPES)]);
	expect(await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ id });
	expect(await mailboxesOf(db, USER)).toHaveLength(1);
	const box = await mailboxOf(db, USER, id);
	expect(box).toMatchObject({ auth: "microsoft", sessionUrl: "imaps://outlook.office365.com", smtpUrl: "smtp://smtp.office365.com:587", username: ME, error: null });
	expect(box?.authRevision === before?.authRevision).toBe(false);
	const grant = db.sqlite.prepare(`SELECT level, revision FROM "grant" WHERE mailbox_id = ?1`).get(id) as { level: string; revision: string };
	expect(grant.level).toBe("read");
	expect(grant.revision === "rev-1").toBe(false);
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM draft").get()).toEqual({ n: 0 });
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM watch").get()).toEqual({ n: 0 });
	expect(db.sqlite.prepare("SELECT state FROM ask WHERE id = 'ask-1'").get()).toEqual({ state: "declined" });
	expect(await mailboxOf(db, "u2", other)).toMatchObject({ auth: "password", username: "me-login" });
});

test("a sign-in naming a mailbox of another person or address connects its own mailbox and moves nothing", async () => {
	const { env, db } = world();
	const imapPlace = { kind: "imap" as const, imapHost: "imap-mail.outlook.com", smtp: { host: "smtp-mail.outlook.com", port: 587, secure: false } };
	const theirs = await saved(env, { userId: "u2", address: ME, name: ME, username: "me-login", secret: "app-password-of-theirs" }, imapPlace);
	const start = await started(env, "microsoft", USER, theirs);
	provider = fakeProvider([tokens("a1", "refresh-secret-token-1", MAIL_SCOPES)]);
	const done = await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW);
	if (!("id" in done)) throw new Error(`expected mailbox id, got ${done.error}`);
	expect(done.id === theirs).toBe(false);
	expect(await mailboxOf(db, "u2", theirs)).toMatchObject({ auth: "password", sessionUrl: "imaps://imap-mail.outlook.com" });
	expect(await mailboxOf(db, USER, done.id)).toMatchObject({ auth: "microsoft" });
});

test("a draft written on the old server while the mailbox moved is not kept for the new one", async () => {
	const { env, db } = world();
	const imapPlace = { kind: "imap" as const, imapHost: "imap-mail.outlook.com", smtp: { host: "smtp-mail.outlook.com", port: 587, secure: false } };
	const id = await saved(env, { userId: USER, address: ME, name: ME, username: "me-login", secret: "app-password-of-mine" }, imapPlace);
	const before = (await mailboxOf(db, USER, id))?.authRevision ?? "";
	const draft = { mailboxId: id, emailId: "old-1", userId: USER, clientId: "agent-1", replyTo: null, createdAt: NOW };
	expect(await rememberDraft(db, draft, before)).toBe(true);

	const start = await started(env, "microsoft", USER, id);
	provider = fakeProvider([tokens("a1", "r1", MAIL_SCOPES)]);
	expect(await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ id });
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM draft").get()).toEqual({ n: 0 });
	// A draft_mail that began on the old server ends after the move: its draft id names nothing of the new server.
	expect(await rememberDraft(db, { ...draft, emailId: "old-2" }, before)).toBe(false);
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM draft").get()).toEqual({ n: 0 });
	const after = (await mailboxOf(db, USER, id))?.authRevision ?? "";
	expect(await rememberDraft(db, { ...draft, emailId: "new-1" }, after)).toBe(true);
});

test("reconnecting one mailbox with the login of another of the person's is refused, and both stay as they were", async () => {
	const { env, db } = world();
	const imapPlace = { kind: "imap" as const, imapHost: "imap-mail.outlook.com", smtp: { host: "smtp-mail.outlook.com", port: 587, secure: false } };
	const target = await saved(env, { userId: USER, address: ME, name: ME, username: "me-login", secret: "app-password-of-mine" }, imapPlace);
	const other = await saved(env, { userId: USER, address: "other@example.com", name: "other@example.com", username: ME, auth: "microsoft", secret: JSON.stringify({ refresh: "r0", access: "a0", expiresAt: NOW + 3600 }) }, { kind: "imap", imapHost: "outlook.office365.com", smtp: { host: "smtp.office365.com", port: 587, secure: false } });
	const before = await mailboxesOf(db, USER);

	const start = await started(env, "microsoft", USER, target);
	provider = fakeProvider([tokens("a1", "r1", MAIL_SCOPES)]);
	expect(await finishSignIn(env, "microsoft", USER, { code: "c1", state: start.state }, start.cookie, NOW)).toEqual({ error: "taken" });
	expect(await mailboxesOf(db, USER)).toEqual(before);
	expect(await mailboxOf(db, USER, other)).toMatchObject({ address: "other@example.com", auth: "microsoft" });
	expect(await mailboxOf(db, USER, target)).toMatchObject({ auth: "password", username: "me-login" });
});
