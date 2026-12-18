// The whole Worker, as a browser and an agent meet it: sign in with a mailed code, connect a mailbox, make a key agent, give
// it access, call tools with the key, answer a waiting send, and delete the account.
import { expect, spyOn, test } from "bun:test";
import { handlers as app } from "./index.ts";
import type { Env } from "./core/env.ts";
import type { ActivityCounts, ActivityPage, AgentPage, AsksPage, GrantPage, GrantsPage, MailboxesPage, Managers, Named, NewAgent, NewManager, Overview, PanelState } from "./panel/types.ts";
import { createD1 } from "./testing/d1.ts";
import { fakeJmap, PASSWORD } from "./testing/jmap.ts";
import { mcpClient, testEnv } from "./testing/mcp.ts";

const SITE = "http://localhost:8787";
const OURS = { "sec-fetch-site": "same-origin" };

function world(extra: Partial<Env> = {}) {
	const db = createD1();
	const ASSETS = { fetch: async () => new Response('<!doctype html><div id="root"></div>', { headers: { "content-type": "text/html" } }) };
	const env = testEnv(db, { PUBLIC_URL: SITE, ASSETS: ASSETS as unknown as Fetcher, ...extra });
	const jmap = fakeJmap();
	const ask = (path: string, init: RequestInit = {}) => app.fetch(new Request(`${SITE}${path}`, init), env);
	return { db, env, jmap, ask };
}

const BROWSER = { "user-agent": "TestBrowser/1", "x-forwarded-for": "203.0.113.7", "cf-connecting-ip": "203.0.113.7" };
const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { ...OURS, ...BROWSER, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

/** Signs `email` in through the two forms; the session cookie. The code is read from the log a local run prints it to. */
async function signIn(w: ReturnType<typeof world>, email: string, next = "/panel"): Promise<string> {
	const done = await codeSignIn(w, email, { next });
	expect(done.headers.get("location")).toBe(next);
	return cookieOf(done);
}

const cookieOf = (response: Response): string => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

/** The two forms of a code sign-in, with what the page carries; the answer to the second. */
async function codeSignIn(w: ReturnType<typeof world>, email: string, carry: Record<string, string>): Promise<Response> {
	const log = spyOn(console, "log").mockImplementation(() => {});
	try {
		const asked = await w.ask("/sign-in", form({ email, ...carry }));
		expect(asked.status).toBe(200);
		expect(await asked.text()).toContain("Check your mail");
		const code = /: (\d{6})$/.exec(String(log.mock.calls.at(-1)?.[0]))?.[1] ?? "";
		const done = await w.ask("/sign-in/code", form({ email, code, ...carry }));
		expect(done.status).toBe(302);
		return done;
	} finally {
		log.mockRestore();
	}
}

/** Registers an agent and starts its authorization; the sign-in page's address. */
async function startAgent(w: ReturnType<typeof world>, extra: Record<string, string> = {}): Promise<{ clientId: string; login: string }> {
	const registered = await w.ask("/api/auth/oauth2/register", { method: "POST", headers: { "content-type": "application/json", ...BROWSER }, body: JSON.stringify({ redirect_uris: ["http://localhost:9/cb"], token_endpoint_auth_method: "none", client_name: "Test agent" }) });
	const clientId = ((await registered.json()) as { client_id: string }).client_id;
	expect(clientId).toBeTruthy();
	const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:9/cb", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", state: "s1", resource: `${SITE}/mcp`, ...extra })}`;
	const toLogin = await w.ask(authorize);
	expect(toLogin.status).toBe(302);
	const login = toLogin.headers.get("location") ?? "";
	expect(login.startsWith("/sign-in?")).toBe(true);
	return { clientId, login };
}

/** An MCP client's request as it reaches this copy: at its own address (PUBLIC_URL), which the endpoint checks. */
const atMcp = (w: ReturnType<typeof world>) => async (request: Request) => app.fetch(new Request(`${SITE}/mcp`, { method: "POST", headers: request.headers, body: await request.text() }), w.env);

/** The signed request the sign-in page carries in its forms. */
const carriedOf = (page: string): string => /name="oauth_query" value="([^"]+)"/.exec(page)?.[1]?.replaceAll("&amp;", "&") ?? "";

const json = (cookie: string, method: string, body?: unknown): RequestInit => ({ method, headers: { cookie, ...OURS, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test("a post whose body is no form is the sender's mistake, not a failure of ours", async () => {
	const w = world();
	const said = spyOn(console, "error").mockImplementation(() => {});
	try {
		const asked = await w.ask("/sign-in", { method: "POST", headers: { ...OURS, ...BROWSER, "content-type": "text/plain" }, body: "x" });
		expect(asked.status).toBe(400);
		expect(said).not.toHaveBeenCalled();
	} finally {
		said.mockRestore();
	}
});

test("a person signs in with the code mailed to them, and a wrong code signs nobody in", async () => {
	const w = world();
	const log = spyOn(console, "log").mockImplementation(() => {});
	await w.ask("/sign-in", form({ email: "zoe@example.com", next: "/panel" }));
	log.mockRestore();
	const wrong = await w.ask("/sign-in/code", form({ email: "zoe@example.com", code: "000000", next: "/panel" }));
	expect(wrong.status).toBe(400);
	expect(wrong.headers.getSetCookie()).toEqual([]);
	const cookie = await signIn(w, "zoe@example.com");
	const state = (await (await w.ask("/api/panel/state", { headers: { cookie } })).json()) as PanelState;
	expect(state.me.email).toBe("zoe@example.com");
	expect(state).toMatchObject({ paused: false, counts: { mailboxes: 0, broken: 0, agents: 0, keyAgents: 0, granted: 0, cutOff: 0 }, waiting: 0, mcpUrl: `${SITE}/mcp` });
	expect((await w.ask("/panel/agents", { headers: { cookie } })).status).toBe(200);
	expect(w.db.sqlite.prepare("SELECT ipAddress, userAgent FROM session").all()).toEqual([{ ipAddress: null, userAgent: null }]);
});

test("an agent's OAuth sign-in survives the person signing in first, and ends at its redirect with a code", async () => {
	const w = world();
	const cookie0 = await signIn(w, "zoe@example.com");
	const mailbox = ((await (await w.ask("/api/panel/mailboxes", json(cookie0, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string }).id;
	const { login } = await startAgent(w);
	const oauthQuery = carriedOf(await (await w.ask(login)).text());
	expect(oauthQuery).toContain("sig=");
	const done = await codeSignIn(w, "zoe@example.com", { next: "/panel", oauth_query: oauthQuery });
	const cookie = cookieOf(done);
	const consentAt = done.headers.get("location") ?? "";
	expect(consentAt.startsWith("/consent?")).toBe(true);
	expect(await (await w.ask(consentAt, { headers: { cookie } })).text()).toContain("Test agent");
	const answer = await w.ask("/consent", { ...form({ oauth_query: consentAt.slice("/consent?".length), accept: "yes", ends: "keep", [`level:${mailbox}`]: "read" }), headers: { ...OURS, cookie, "content-type": "application/x-www-form-urlencoded" } });
	expect(answer.status).toBe(302);
	const back = new URL(answer.headers.get("location") ?? "");
	expect(back.origin + back.pathname).toBe("http://localhost:9/cb");
	expect(back.searchParams.get("code")).toBeTruthy();
	expect(back.searchParams.get("state")).toBe("s1");
});

test("an agent asking for a fresh login does not send the person back to sign-in after it", async () => {
	const w = world();
	await signIn(w, "zoe@example.com");
	const { login } = await startAgent(w, { prompt: "login" });
	const done = await codeSignIn(w, "zoe@example.com", { next: "/panel", oauth_query: carriedOf(await (await w.ask(login)).text()) });
	expect(done.headers.get("location")?.startsWith("/consent?")).toBe(true);
});

test("a forged agent request is not carried, and the sign-in ends where `next` says", async () => {
	const w = world();
	const page = await (await w.ask("/sign-in?client_id=x&redirect_uri=https%3A%2F%2Fevil.example&sig=forged&exp=9999999999")).text();
	expect(carriedOf(page)).toBe("");
	expect((await codeSignIn(w, "zoe@example.com", { next: "/panel", oauth_query: "client_id=x&sig=forged" })).headers.get("location")).toBe("/panel");
});

test("provider buttons show only for providers with both values set, and start at the provider", async () => {
	const none = await (await world().ask("/sign-in")).text();
	expect(none).not.toContain("Continue with");
	const w = world({ GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret", GITHUB_CLIENT_ID: "only-id" });
	const page = await (await w.ask("/sign-in")).text();
	expect(page).toContain("Continue with Google");
	expect(page).not.toContain("Continue with GitHub");
	const started = await w.ask("/sign-in/social", form({ provider: "google", next: "/panel" }));
	expect(started.status).toBe(302);
	const at = new URL(started.headers.get("location") ?? "");
	expect(at.host).toBe("accounts.google.com");
	expect(at.searchParams.get("client_id")).toBe("gid");
	expect(started.headers.getSetCookie().length).toBeGreaterThan(0);
	expect((await w.ask("/sign-in/social", form({ provider: "github", next: "/panel" }))).headers.get("location")).toBe("/sign-in?error=provider");
	expect(await (await w.ask("/sign-in?error=start")).text()).toContain("did not finish");
});

test("better-auth endpoints nothing here uses answer 404", async () => {
	const w = world({ GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret" });
	for (const path of ["/sign-in/social", "/update-user", "/change-email", "/delete-user", "/get-access-token", "/sign-up/email", "/token"]) {
		const answer = await w.ask(`/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
		expect([path, answer.status]).toEqual([path, 404]);
	}
});

test("past the per-IP limit sign-in and registration answer 429", async () => {
	const SHUT: RateLimit = { limit: async () => ({ success: false }) };
	const w = world({ SIGN_IN_LIMIT: SHUT, REGISTER_LIMIT: SHUT });
	expect((await w.ask("/sign-in", form({ email: "zoe@example.com", next: "/panel" }))).status).toBe(429);
	expect((await w.ask("/sign-in/code", form({ email: "zoe@example.com", code: "123456", next: "/panel" }))).status).toBe(429);
	expect((await w.ask("/api/auth/oauth2/register", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(429);
	expect(w.db.sqlite.prepare("SELECT count(*) AS n FROM verification").get()).toEqual({ n: 0 });
});

test("the daily sweep drops agents nobody let in, a day after they registered", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");
	const mailbox = ((await (await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string }).id;
	const unused = await startAgent(w);
	const used = await startAgent(w);
	const done = await codeSignIn(w, "zoe@example.com", { next: "/panel", oauth_query: carriedOf(await (await w.ask(used.login)).text()) });
	const consentAt = done.headers.get("location") ?? "";
	await w.ask("/consent", { ...form({ oauth_query: consentAt.slice("/consent?".length), accept: "yes", ends: "keep", [`level:${mailbox}`]: "read" }), headers: { ...OURS, cookie: cookieOf(done), "content-type": "application/x-www-form-urlencoded" } });
	const { sweep } = await import("./guards/sweep.ts");
	const ids = () => (w.db.sqlite.prepare('SELECT "clientId" AS id FROM oauthClient').all() as { id: string }[]).map((row) => row.id);
	expect(await sweep(w.db as unknown as D1Database, Math.floor(Date.now() / 1000))).toMatchObject({ clients: 0 });
	expect(await sweep(w.db as unknown as D1Database, Math.floor(Date.now() / 1000) + 2 * 86_400)).toMatchObject({ clients: 1 });
	expect(ids()).toEqual([used.clientId]);
	expect(ids()).not.toContain(unused.clientId);
});

/** GitHub's answers in a sign-in, for its account 42 with the verified address `email`; every other fetch goes out as before. */
function fakeGitHub(email: string) {
	const real = globalThis.fetch;
	return spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url.startsWith("https://github.com/login/oauth/access_token")) return Response.json({ access_token: "gh-token", token_type: "bearer", scope: "read:user,user:email" });
		if (url === "https://api.github.com/user") return Response.json({ id: 42, login: "zoe", name: "Zoe", email, avatar_url: "https://avatars.example/42" });
		if (url === "https://api.github.com/user/emails") return Response.json([{ email, primary: true, verified: true, visibility: "public" }]);
		return real(input, init);
	}) as typeof fetch);
}

/** Comes back from GitHub to the callback with the cookies the start set: a redirect from our page, or the panel's `{ url }`. */
async function backFromGitHub(w: ReturnType<typeof world>, started: Response, cookie = ""): Promise<Response> {
	const to = started.headers.get("location") ?? ((await started.clone().json()) as { url: string }).url;
	const state = new URL(to).searchParams.get("state") ?? "";
	const cookies = [cookie, cookieOf(started)].filter(Boolean).join("; ");
	return w.ask(`/api/auth/callback/github?code=c&state=${encodeURIComponent(state)}`, { headers: { ...BROWSER, cookie: cookies } });
}

test("a GitHub account opens only the account it was linked to in the panel, never one by its address", async () => {
	const w = world({ GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret" });
	const cookie = await signIn(w, "zoe@example.com");
	const github = fakeGitHub("zoe@example.com");
	const viaGitHub = async () => backFromGitHub(w, await w.ask("/sign-in/social", form({ provider: "github", next: "/panel" })));
	const session = /session_token=[^;\s]/;
	try {
		const refused = await viaGitHub();
		expect(refused.headers.get("location")).toContain("error=account_not_linked");
		expect(cookieOf(refused)).not.toMatch(session);
		expect(await (await w.ask("/sign-in?error=account_not_linked")).text()).toContain("connect this account under Settings");

		const started = await w.ask("/api/panel/sign-in/github", json(cookie, "POST"));
		expect(started.status).toBe(200);
		expect((await backFromGitHub(w, started, cookie)).headers.get("location")).toBe("/panel/settings");
		const state = (await (await w.ask("/api/panel/state", json(cookie, "GET"))).json()) as PanelState;
		expect(state.signIn).toEqual([{ provider: "github", linked: true }]);
		const opened = await viaGitHub();
		expect(opened.headers.get("location")).toBe("/panel");
		expect(cookieOf(opened)).toMatch(session);

		const last = await w.ask("/api/panel/sign-in/github", json(cookie, "DELETE"));
		expect(last.status).toBe(409);
		expect(await last.json()).toMatchObject({ error: "last_sign_in" });
		expect(cookieOf(await viaGitHub())).toMatch(session);
		Object.assign(w.env, { MAIL_FROM: "login@example.com", SMTP_HOST: "smtp.example.com", SMTP_PASSWORD: "test-only" });
		expect((await w.ask("/api/panel/sign-in/github", json(cookie, "DELETE"))).status).toBe(204);
		expect((await viaGitHub()).headers.get("location")).toContain("error=account_not_linked");
	} finally {
		github.mockRestore();
	}
});

test("a provider account made ahead of the owner with an unproven address is dropped when the owner signs in by code", async () => {
	// Someone signs in with a provider account that claims zoe's address but has not proven it: better-auth makes the user and links
	// the account, without a session. Were the link kept, zoe's code sign-in would prove the address and open her account to them.
	const w = world();
	w.db.sqlite.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('early', 'x', 'zoe@example.com', 0, 0, 0)`).run();
	w.db.sqlite.prepare(`INSERT INTO account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt") VALUES ('a1', '42', 'github', 'early', 0, 0)`).run();
	await signIn(w, "zoe@example.com");
	expect(w.db.sqlite.prepare(`SELECT count(*) AS n FROM account WHERE "providerId" = 'github'`).get()).toEqual({ n: 0 });
	expect(w.db.sqlite.prepare(`SELECT "emailVerified" AS verified FROM "user" WHERE id = 'early'`).get()).toEqual({ verified: 1 });
});

test("the daily sweep drops call records past their days and the counters of past hours and days", async () => {
	const w = world();
	await signIn(w, "zoe@example.com");
	const now = Math.floor(Date.now() / 1000);
	const { id } = w.db.sqlite.prepare('SELECT id FROM "user"').get() as { id: string };
	const count = (table: string) => w.db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get();
	w.db.sqlite.prepare("INSERT INTO activity (user_id, client_id, tool, outcome, at) VALUES (?1, 'c', 'read_mail', 'done', ?2), (?1, 'c', 'read_mail', 'done', ?3)").run(id, now - 31 * 86_400, now);
	w.db.sqlite.prepare("INSERT INTO usage_day (user_id, day, calls) VALUES (?1, '2000-01-01', 1)").run(id);
	const { sweep } = await import("./guards/sweep.ts");
	expect(await sweep(w.db as unknown as D1Database, now)).toEqual({ clients: 0, unproven: 0, grants: 0, activity: 1, drafts: 0, usageDays: 1, attempts: 0, hooks: 0 });
	expect(count("activity")).toEqual({ n: 1 });
	expect(count("attempt")).not.toEqual({ n: 0 });
	await sweep(w.db as unknown as D1Database, now + 2 * 86_400);
	expect(count("attempt")).toEqual({ n: 0 });
});

test("without a session the panel sends to sign-in and its API answers nothing", async () => {
	const w = world();
	const page = await w.ask("/panel/agents");
	expect(page.status).toBe(302);
	expect(page.headers.get("location")).toBe("/sign-in?next=%2Fpanel%2Fagents");
	expect((await w.ask("/api/panel/state")).status).toBe(302);
});

test("only invited addresses sign in while SIGN_IN_ALLOW is set", async () => {
	const w = world({ SIGN_IN_ALLOW: "zoe@example.com, *@team.example" });
	const refused = await w.ask("/sign-in", form({ email: "eve@evil.example", next: "/panel" }));
	expect(refused.status).toBe(403);
	expect(w.db.sqlite.prepare(`SELECT count(*) AS n FROM verification`).get()).toEqual({ n: 0 });
	expect(await signIn(w, "sam@team.example")).toContain("session_token");
});

test("nobody signs in while SIGN_IN_ALLOW is unset, and a copy that is not set up answers only which settings it lacks", async () => {
	const closed = world({ SIGN_IN_ALLOW: undefined });
	expect((await closed.ask("/sign-in", form({ email: "zoe@example.com", next: "/panel" }))).status).toBe(403);
	expect(closed.db.sqlite.prepare(`SELECT count(*) AS n FROM verification`).get()).toEqual({ n: 0 });
	for (const unset of [{ AUTH_SECRET: "" }, { TOKEN_KEY: "short" }, { PUBLIC_URL: "https://mail.example.com/path" }]) {
		const answer = await world(unset).ask("/sign-in");
		expect(answer.status).toBe(503);
		expect(await answer.text()).toContain(Object.keys(unset)[0] as string);
	}
});

test("the sign-in forms take no post from another site, and better-auth's own code endpoints are closed", async () => {
	const w = world();
	const foreign = await w.ask("/sign-in", { method: "POST", headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" }, body: "email=zoe%40example.com" });
	expect(foreign.status).toBe(403);
	const direct = await w.ask("/api/auth/email-otp/send-verification-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "zoe@example.com", type: "sign-in" }) });
	expect(direct.status).toBe(404);
	const signIn = await w.ask("/api/auth/sign-in/email-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "zoe@example.com", otp: "123456" }) });
	expect(signIn.status).toBe(404);
});

test("a mailbox sign-in starts only at a provider this copy has a client for, and its answer is checked against the browser's start", async () => {
	const off = world();
	const offCookie = await signIn(off, "zoe@example.com");
	expect(((await (await off.ask("/api/panel/state", { headers: { cookie: offCookie } })).json()) as PanelState).mailSignIn).toEqual([]);
	expect((await off.ask("/api/panel/mailboxes/sign-in/microsoft", json(offCookie, "POST", { address: "me@example.com" }))).status).toBe(404);

	const w = world({ MICROSOFT_MAIL_CLIENT_ID: "ms-id", MICROSOFT_MAIL_CLIENT_SECRET: "ms-secret" });
	const cookie = await signIn(w, "zoe@example.com");
	expect(((await (await w.ask("/api/panel/state", { headers: { cookie } })).json()) as PanelState).mailSignIn).toEqual(["microsoft"]);
	expect((await w.ask("/api/panel/mailboxes/sign-in/google", json(cookie, "POST", { address: "me@gmail.com" }))).status).toBe(404);
	// Connecting again names one of the person's own mailboxes, of this address.
	expect((await w.ask("/api/panel/mailboxes/sign-in/microsoft", json(cookie, "POST", { address: "me@example.com", mailboxId: "not-theirs" }))).status).toBe(404);
	const started = await w.ask("/api/panel/mailboxes/sign-in/microsoft", json(cookie, "POST", { address: "me@example.com" }));
	expect(started.status).toBe(200);
	const at = new URL(((await started.json()) as { url: string }).url);
	expect(at.host).toBe("login.microsoftonline.com");
	expect(at.searchParams.get("redirect_uri")).toBe(`${SITE}/connect/microsoft/callback`);
	// A copy on http://localhost cannot keep a __Host- cookie.
	const set = started.headers.getSetCookie().find((one) => one.startsWith("mv_connect=")) ?? "";
	expect(set).toContain("HttpOnly");
	expect(set).toContain("SameSite=Lax");
	expect(set).not.toContain("me@example.com");

	const state = at.searchParams.get("state") ?? "";
	const elsewhere = await w.ask(`/connect/microsoft/callback?code=c1&state=${state}`, { headers: { cookie } });
	expect(elsewhere.headers.get("location")).toBe("/panel/mailboxes?connect=expired");
	const forged = await w.ask("/connect/microsoft/callback?code=c1&state=forged", { headers: { cookie: `${cookie}; ${set.split(";")[0]}` } });
	expect(forged.headers.get("location")).toBe("/panel/mailboxes?connect=expired");
	expect(forged.headers.getSetCookie().some((one) => one.startsWith("mv_connect=;"))).toBe(true);
	const declined = await w.ask(`/connect/microsoft/callback?error=access_denied&state=${state}`, { headers: { cookie: `${cookie}; ${set.split(";")[0]}` } });
	expect(declined.headers.get("location")).toBe("/panel/mailboxes?connect=denied");
	// Without a session the provider's code goes nowhere further, not into a sign-in's `next`.
	const signedOut = await w.ask(`/connect/microsoft/callback?code=c1&state=${state}`, { headers: { cookie: set.split(";")[0] ?? "" } });
	expect(signedOut.headers.get("location")).toBe("/panel/mailboxes?connect=expired");
	expect(signedOut.headers.getSetCookie().some((one) => one.startsWith("mv_connect=;"))).toBe(true);
	expect(w.db.sqlite.prepare("SELECT count(*) AS n FROM mailbox").get()).toEqual({ n: 0 });
});

test("a mail server that answers discovery with a session holding no accounts, as Stalwart does, connects", async () => {
	const w = world();
	w.jmap.anonymousSession = true;
	const cookie = await signIn(w, "zoe@example.com");
	const first = await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD }));
	expect(await first.json()).toMatchObject({ error: "confirm", servers: ["JMAP example.com:443"] });
	expect(w.jmap.seen.every((line) => line.endsWith("anonymous"))).toBe(true);
	expect((await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).status).toBe(200);
	expect(w.jmap.seen).toContain("GET /jmap/session anonymous");
});

test("connect a mailbox, make a key agent, grant it, use it, answer its send, remove it", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");

	const wrong = await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: "nope", approved: "JMAP example.com:443" }));
	expect(wrong.status).toBe(422);
	expect(((await wrong.json()) as { error: string }).error).toBe("refused");
	// The password went only to the mail server's own address, after it answered like a JMAP server.
	expect(w.jmap.seen.every((line) => line.includes("/.well-known/jmap") || line.includes("/jmap/"))).toBe(true);

	const connected = await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }));
	expect(connected.status).toBe(200);
	const mailbox = ((await connected.json()) as { id: string }).id;
	const stored = w.db.sqlite.prepare("SELECT secret_enc FROM mailbox").get() as { secret_enc: string };
	expect(stored.secret_enc).not.toContain(PASSWORD);

	const shape = (await (await w.ask(`/api/panel/mailboxes/${mailbox}/shape`, { headers: { cookie } })).json()) as { folders: { name: string }[]; addresses: string[] };
	expect(shape.addresses).toEqual(["me@example.com"]);
	expect(shape.folders.map((folder) => folder.name)).toContain("Invoices");

	const made = (await (await w.ask("/api/panel/agents", json(cookie, "POST", { name: "Inbox helper" }))).json()) as NewAgent;
	expect(made.key.startsWith("mvk_")).toBe(true);
	expect(JSON.stringify(w.db.sqlite.prepare("SELECT * FROM agent_key").all())).not.toContain(made.key);
	const agent = mcpClient(atMcp(w), { authorization: `Bearer ${made.key}` });
	expect(await agent.tools()).toEqual(["list_mailboxes"]);

	const granted = await w.ask(`/api/panel/agents/${made.clientId}/grants/${mailbox}`, json(cookie, "PUT", { level: "ask", rules: { days: 30 }, expiresAt: null }));
	expect(granted.status).toBe(204);
	expect(await agent.tools()).toContain("send_mail");
	const bad = await w.ask(`/api/panel/agents/${made.clientId}/grants/${mailbox}`, json(cookie, "PUT", { level: "owner", rules: {}, expiresAt: null }));
	expect(bad.status).toBe(400);

	const draft = await agent.call("draft_mail", { mailbox: "me@example.com", to: ["ada@there.example"], subject: "Lunch", body: "Friday at noon?" });
	expect((await agent.call("send_mail", { mailbox: "me@example.com", draft: draft.draft })).state).toBe("waiting_for_person");
	const state = (await (await w.ask("/api/panel/state", { headers: { cookie } })).json()) as PanelState;
	expect(state.waiting).toBe(1);
	expect(state.counts).toEqual({ mailboxes: 1, broken: 0, agents: 1, keyAgents: 1, granted: 1, cutOff: 0 });
	const read = async <T>(path: string) => (await (await w.ask(`/api/panel${path}`, { headers: { cookie } })).json()) as T;
	expect((await read<GrantsPage>(`/agents/${made.clientId}/grants`)).rows).toMatchObject([{ mailboxId: mailbox, address: "me@example.com", problem: null, level: "ask", rules: { days: 30 } }]);
	expect(await read<GrantPage>(`/agents/${made.clientId}/grants/${mailbox}`)).toMatchObject({ agent: { name: "Inbox helper", keyed: true, mailboxes: 1 }, mailbox: { address: "me@example.com" }, grant: { level: "ask" } });
	expect((await w.ask(`/api/panel/agents/nobody/grants/${mailbox}`, { headers: { cookie } })).status).toBe(404);
	const boxes = await read<MailboxesPage>("/mailboxes?q=ME@");
	expect(boxes.counts).toEqual({ all: 1, broken: 0, unused: 0 });
	expect(boxes.rows).toMatchObject([{ id: mailbox, address: "me@example.com", problem: null, agents: 1 }]);
	expect(await read<Named[]>("/names/agents?q=inbox")).toEqual([{ id: made.clientId, name: "Inbox helper" }]);
	expect(await read<Named[]>("/names/mailboxes")).toEqual([{ id: mailbox, name: "me@example.com" }]);
	expect(await read<Named[]>(`/names/mailboxes?without=${made.clientId}`)).toEqual([]);

	const sends = await read<AsksPage>("/asks");
	expect(sends).toMatchObject({ total: 1, counts: { waiting: 1, sent: 0, declined: 0, failed: 0 }, page: 1 });
	const [waiting] = sends.rows;
	expect(waiting).toMatchObject({ agent: "Inbox helper", mailbox: "me@example.com", state: "waiting", mail: { to: ["ada@there.example"], subject: "Lunch" } });
	expect(waiting?.mail?.text).toContain("Friday at noon?");
	const yes = await w.ask(`/api/panel/asks/${waiting?.id}`, json(cookie, "POST", { yes: true }));
	expect(await yes.json()).toEqual({ state: "sent", reason: null });
	expect(w.jmap.sent).toEqual([{ emailId: String(draft.draft), to: ["ada@there.example"] }]);
	expect((await w.ask(`/api/panel/asks/${waiting?.id}`, json(cookie, "POST", { yes: true }))).status).toBe(409);
	expect((await read<AsksPage>("/asks")).rows).toEqual([]);
	expect((await read<AsksPage>(`/asks?only=sent&agent=${made.clientId}`)).rows).toMatchObject([{ id: waiting?.id, state: "sent", agent: "Inbox helper", mail: null }]);

	const activity = (await (await w.ask("/api/panel/activity", { headers: { cookie } })).json()) as { rows: { tool: string; outcome: string; agent: string }[] };
	expect(activity.rows.map((row) => `${row.tool}:${row.outcome}`)).toEqual(["send_mail:done", "send_mail:asked", "draft_mail:done"]);
	const only = async (query: string) => ((await (await w.ask(`/api/panel/activity?${query}`, { headers: { cookie } })).json()) as { rows: { tool: string; outcome: string }[] }).rows.map((row) => `${row.tool}:${row.outcome}`);
	expect(await only("outcome=asked")).toEqual(["send_mail:asked"]);
	expect(await only(`agent=${made.clientId}&mailbox=${mailbox}&outcome=done`)).toEqual(["send_mail:done", "draft_mail:done"]);
	expect(await only("agent=someone-else")).toEqual([]);
	expect(await only("tool=draft_mail")).toEqual(["draft_mail:done"]);
	expect((await read<ActivityCounts>("/activity/counts")).ended).toEqual({ done: 2, asked: 1, refused: 0, failed: 0 });
	expect((await read<ActivityCounts>("/activity/counts?outcome=asked&offset=120")).byDay.reduce((sum, day) => sum + day.calls, 0)).toBe(1);
	const page = await read<AgentPage>(`/agents/${made.clientId}`);
	expect(page).toMatchObject({ name: "Inbox helper", keyed: true, mailboxes: 1, today: 3, calls: 3, refused: 0 });
	expect(page.latest.map((row) => row.tool)).toEqual(["send_mail", "send_mail", "draft_mail"]);
	expect((await w.ask("/api/panel/agents/nobody", { headers: { cookie } })).status).toBe(404);
	// The record names mail by id and count only.
	expect(JSON.stringify(w.db.sqlite.prepare("SELECT * FROM activity").all())).not.toMatch(/Lunch|Friday|ada@there/);

	const overview = (await (await w.ask("/api/panel/overview?days=7", { headers: { cookie } })).json()) as Overview;
	expect(overview).toMatchObject({ days: 7, ended: { done: 2, asked: 1, refused: 0, failed: 0 }, waitingSince: null });
	expect(overview.agents).toEqual([{ id: made.clientId, name: "Inbox helper", here: true, calls: 3 }]);
	expect(overview.mailboxes).toEqual([{ id: mailbox, name: "me@example.com", here: true, calls: 3 }]);
	expect(overview.byDay).toHaveLength(7);
	expect(overview.byDay.reduce((sum, day) => sum + day.calls, 0)).toBe(3);
	expect(overview.latest.map((row) => `${row.agent}:${row.tool}`)).toEqual(["Inbox helper:send_mail", "Inbox helper:send_mail", "Inbox helper:draft_mail"]);

	expect((await w.ask("/api/panel/pause", json(cookie, "POST", { paused: true }))).status).toBe(204);
	expect((await agent.call("list_mailboxes")).error).toContain("paused");
	await w.ask("/api/panel/pause", json(cookie, "POST", { paused: false }));

	// A new name and a new key: the old key is shut out, the grants stay.
	const withKey = (key: string) => app.fetch(new Request(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}" }), w.env);
	expect((await w.ask(`/api/panel/agents/${made.clientId}`, json(cookie, "PATCH", { name: "Front desk" }))).status).toBe(204);
	expect((await w.ask(`/api/panel/agents/${made.clientId}`, json(cookie, "PATCH", { name: " " }))).status).toBe(400);
	const renewed = (await (await w.ask(`/api/panel/agents/${made.clientId}/key`, json(cookie, "POST"))).json()) as NewAgent;
	expect(renewed.clientId).toBe(made.clientId);
	expect(renewed.key).not.toBe(made.key);
	expect((await withKey(made.key)).status).toBe(401);
	const again = mcpClient(atMcp(w), { authorization: `Bearer ${renewed.key}` });
	expect(await again.tools()).toContain("send_mail");
	expect(await read<GrantPage>(`/agents/${made.clientId}/grants/${mailbox}`)).toMatchObject({ agent: { name: "Front desk", keyed: true }, grant: { level: "ask" } });

	expect((await w.ask(`/api/panel/agents/${made.clientId}`, json(cookie, "DELETE"))).status).toBe(204);
	expect((await withKey(renewed.key)).status).toBe(401);
});

test("one person never reads or changes another's mailbox, agents or asks", async () => {
	const w = world();
	const zoe = await signIn(w, "zoe@example.com");
	const mailbox = ((await (await w.ask("/api/panel/mailboxes", json(zoe, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string }).id;
	const agent = (await (await w.ask("/api/panel/agents", json(zoe, "POST", { name: "Zoe's" }))).json()) as NewAgent;
	const eve = await signIn(w, "eve@example.com");
	expect((await w.ask(`/api/panel/mailboxes/${mailbox}/shape`, { headers: { cookie: eve } })).status).toBe(404);
	expect((await w.ask(`/api/panel/mailboxes/${mailbox}`, json(eve, "DELETE"))).status).toBe(404);
	expect((await w.ask(`/api/panel/agents/${agent.clientId}/grants/${mailbox}`, json(eve, "PUT", { level: "full", rules: {}, expiresAt: null }))).status).toBe(404);
	const own = (await (await w.ask("/api/panel/agents", json(eve, "POST", { name: "Eve's" }))).json()) as NewAgent;
	expect((await w.ask(`/api/panel/agents/${own.clientId}/grants/${mailbox}`, json(eve, "PUT", { level: "full", rules: {}, expiresAt: null }))).status).toBe(404);
	expect(w.db.sqlite.prepare(`SELECT count(*) AS n FROM "grant"`).get()).toEqual({ n: 0 });
	expect((await w.ask(`/api/panel/agents/${agent.clientId}`, json(eve, "PATCH", { name: "Mine now" }))).status).toBe(404);
	expect((await w.ask(`/api/panel/agents/${agent.clientId}/key`, json(eve, "POST"))).status).toBe(404);
	expect((await w.ask(`/api/panel/agents/${agent.clientId}`, { headers: { cookie: eve } })).status).toBe(404);
	expect((await w.ask(`/api/panel/agents/${agent.clientId}/grants/${mailbox}`, { headers: { cookie: eve } })).status).toBe(404);
	expect(await (await w.ask("/api/panel/names/mailboxes", { headers: { cookie: eve } })).json()).toEqual([]);
	expect(await (await w.ask(`/api/panel/names/agents?id=${agent.clientId}`, { headers: { cookie: eve } })).json()).toEqual([]);
	const zoes = mcpClient(atMcp(w), { authorization: `Bearer ${agent.key}` });
	expect(await zoes.tools()).toEqual(["list_mailboxes"]);
});

test("only the person's browser makes a manager; its calls are named in the record, and removing it ends its key", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");
	const mailbox = ((await (await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string }).id;
	const body = { name: "Orchestrator", may: "manage", agentKeys: true, expiresAt: null };
	expect((await w.ask("/api/panel/managers", json(cookie, "POST", { ...body, may: "owner" }))).status).toBe(400);
	expect((await w.ask("/api/panel/managers", json(cookie, "POST", { ...body, expiresAt: 1 }))).status).toBe(400);
	const made = (await (await w.ask("/api/panel/managers", json(cookie, "POST", body))).json()) as NewManager;
	expect(made.key.startsWith("mvm_")).toBe(true);

	const manager = mcpClient(async (request) => app.fetch(new Request(`${SITE}/mcp/manage`, { method: "POST", headers: request.headers, body: await request.text() }), w.env), { authorization: `Bearer ${made.key}` });
	const agent = await manager.call("create_agent", { name: "Helper" });
	expect((await manager.call("set_access", { agent: agent.agent, mailbox, access: "read" })).access).toBe("read");
	// The key is no session: it makes no manager, and reads nothing of the panel's own API.
	const keyed = { authorization: `Bearer ${made.key}`, ...OURS, "content-type": "application/json" };
	expect((await w.ask("/api/panel/managers", { method: "POST", headers: keyed, body: JSON.stringify(body) })).status).toBe(302);
	expect(w.db.sqlite.prepare("SELECT count(*) AS n FROM manager").get()).toEqual({ n: 1 });

	const read = async <T>(path: string, as = cookie) => (await (await w.ask(`/api/panel${path}`, { headers: { cookie: as } })).json()) as T;
	const listed = await read<Managers>("/managers");
	expect(listed).toMatchObject({ max: 5, mcpUrl: `${SITE}/mcp/manage`, rows: [{ id: made.id, name: "Orchestrator", may: "manage", expiresAt: null }] });
	expect(listed.rows[0]?.lastCallAt).toBeGreaterThan(0);
	expect(JSON.stringify(listed)).not.toContain(made.key);
	expect((await read<ActivityPage>("/activity")).rows).toMatchObject([
		{ agent: "Orchestrator", tool: "set_access", mailbox: "me@example.com", about: "Helper", detail: { access: "read" } },
		{ agent: "Orchestrator", tool: "create_agent", about: "Helper" },
	]);
	// A manager is not counted among the agents: it has no page, and no access to give itself.
	expect((await read<Overview>("/overview")).agents).toEqual([]);
	expect((await read<PanelState>("/state")).counts).toMatchObject({ agents: 1, keyAgents: 1, granted: 1 });
	expect(await read<Named[]>(`/names/agents?id=${made.id}`)).toEqual([]);
	expect((await w.ask(`/api/panel/agents/${made.id}/grants/${mailbox}`, json(cookie, "PUT", { level: "full", rules: {}, expiresAt: null }))).status).toBe(404);

	const eve = await signIn(w, "eve@example.com");
	expect((await read<Managers>("/managers", eve)).rows).toEqual([]);
	expect((await w.ask(`/api/panel/managers/${made.id}`, json(eve, "DELETE"))).status).toBe(404);
	expect((await w.ask(`/api/panel/managers/${made.id}`, json(cookie, "DELETE"))).status).toBe(204);
	const knock = await app.fetch(new Request(`${SITE}/mcp/manage`, { method: "POST", headers: { authorization: `Bearer ${made.key}`, "content-type": "application/json" }, body: "{}" }), w.env);
	expect(knock.status).toBe(401);
});

test("deleting the account removes everything of the person", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");
	await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }));
	await w.ask("/api/panel/agents", json(cookie, "POST", { name: "Helper" }));
	await w.ask("/api/panel/managers", json(cookie, "POST", { name: "Orchestrator", may: "look", expiresAt: null }));
	expect((await w.ask("/api/panel/delete-account", json(cookie, "POST", { sure: true }))).status).toBe(204);
	for (const table of ["user", "session", "mailbox", "agent_key", "manager", "grant", "activity", "oauthClient"]) expect(w.db.sqlite.prepare(`SELECT count(*) AS n FROM "${table}"`).get()).toEqual({ n: 0 });
	expect((await w.ask("/api/panel/state", { headers: { cookie } })).status).toBe(302);
});

/** A mailbox, a key agent with `level` on it, for the person of `cookie`. */
async function withAgent(w: ReturnType<typeof world>, cookie: string, level: string): Promise<{ mailbox: string; made: NewAgent; grantPath: string }> {
	const mailbox = ((await (await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string }).id;
	const made = (await (await w.ask("/api/panel/agents", json(cookie, "POST", { name: "Helper" }))).json()) as NewAgent;
	const grantPath = `/api/panel/agents/${made.clientId}/grants/${mailbox}`;
	expect((await w.ask(grantPath, json(cookie, "PUT", { level, rules: {}, expiresAt: null }))).status).toBe(204);
	return { mailbox, made, grantPath };
}

test("an address taken off SIGN_IN_ALLOW loses its session, its agents, its manager and every way back in", async () => {
	const w = world({ GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret" });
	const cookie = await signIn(w, "zoe@example.com");
	const { made } = await withAgent(w, cookie, "read");
	const manager = (await (await w.ask("/api/panel/managers", json(cookie, "POST", { name: "Orchestrator", may: "look", expiresAt: null }))).json()) as NewManager;
	const knock = async () => (await app.fetch(new Request(`${SITE}/mcp/manage`, { method: "POST", headers: { authorization: `Bearer ${manager.key}`, "content-type": "application/json" }, body: "{}" }), w.env)).status;
	const agent = mcpClient(atMcp(w), { authorization: `Bearer ${made.key}` });
	// The provider account names another address than the person's own: the list is read for the account, not for what the provider says.
	const github = fakeGitHub("zoe@elsewhere.example");
	const viaGitHub = async () => backFromGitHub(w, await w.ask("/sign-in/social", form({ provider: "github", next: "/panel" })));
	const session = /session_token=[^;\s]/;
	try {
		expect((await backFromGitHub(w, await w.ask("/api/panel/sign-in/github", json(cookie, "POST")), cookie)).headers.get("location")).toBe("/panel/settings");
		expect(cookieOf(await viaGitHub())).toMatch(session);
		expect(await agent.tools()).toContain("search_mail");
		expect(await knock()).not.toBe(401);

		const sessions = () => (w.db.sqlite.prepare("SELECT count(*) AS n FROM session").get() as { n: number }).n;
		const before = sessions();
		w.env.SIGN_IN_ALLOW = "sam@team.example";
		expect((await w.ask("/api/panel/state", { headers: { cookie } })).status).toBe(302);
		expect((await w.ask("/panel", { headers: { cookie } })).status).toBe(302);
		const probe = () => w.ask("/mcp", { method: "POST", headers: { authorization: `Bearer ${made.key}` }, body: "{}" });
		expect((await probe()).status).toBe(401);
		expect(await knock()).toBe(401);
		expect((await w.ask("/sign-in", form({ email: "zoe@example.com", next: "/panel" }))).status).toBe(403);
		const refused = await viaGitHub();
		expect(refused.headers.get("location")).not.toBe("/panel");
		expect(cookieOf(refused)).not.toMatch(session);
		expect(sessions()).toBe(before);

		// Emptied: nobody at all.
		w.env.SIGN_IN_ALLOW = "";
		expect((await w.ask("/api/panel/state", { headers: { cookie } })).status).toBe(302);
		expect((await probe()).status).toBe(401);

		// Back on the list: what the person set up is as they left it.
		w.env.SIGN_IN_ALLOW = "zoe@example.com";
		expect((await w.ask("/api/panel/state", { headers: { cookie } })).status).toBe(200);
		expect(await agent.tools()).toContain("search_mail");
	} finally {
		github.mockRestore();
	}
});

test("a new key, a new way in, sending without asking and the end of the account take a fresh sign-in", async () => {
	const w = world({ GITHUB_CLIENT_ID: "ghid", GITHUB_CLIENT_SECRET: "ghsecret" });
	const cookie = await signIn(w, "zoe@example.com");
	const { made, grantPath } = await withAgent(w, cookie, "read");
	// The same session, an hour on. The stored time is kept in the form the sign-in library wrote it in.
	const hourAgo = new Date(Date.now() - 3_600_000);
	const stored = w.db.sqlite.prepare(`SELECT "createdAt" AS at FROM session`).get() as { at: string | number };
	w.db.sqlite.prepare(`UPDATE session SET "createdAt" = ?`).run(typeof stored.at === "number" ? hourAgo.getTime() : hourAgo.toISOString());
	const full = { level: "full", rules: {}, expiresAt: null };
	const needFresh: [string, RequestInit][] = [
		["/api/panel/agents", json(cookie, "POST", { name: "Another" })],
		[`/api/panel/agents/${made.clientId}/key`, json(cookie, "POST")],
		["/api/panel/managers", json(cookie, "POST", { name: "Orchestrator", may: "manage", expiresAt: null })],
		["/api/panel/sign-in/github", json(cookie, "POST")],
		["/api/panel/sign-in/github", json(cookie, "DELETE")],
		[grantPath, json(cookie, "PUT", full)],
		["/api/panel/delete-account", json(cookie, "POST", { sure: true })],
	];
	for (const [path, init] of needFresh) {
		const refused = await w.ask(path, init);
		expect(`${path} ${refused.status}`).toBe(`${path} 403`);
		expect(((await refused.json()) as { error: string }).error).toBe("sign_in_again");
	}
	expect(w.db.sqlite.prepare("SELECT (SELECT count(*) FROM agent_key) AS keys, (SELECT count(*) FROM manager) AS managers").get()).toEqual({ keys: 1, managers: 0 });
	// What an open browser still does: everything that gives no new way to the mail.
	expect((await w.ask(grantPath, json(cookie, "PUT", { level: "ask", rules: { days: 7 }, expiresAt: null }))).status).toBe(204);
	expect((await w.ask("/api/panel/pause", json(cookie, "POST", { paused: true }))).status).toBe(204);
	expect((await w.ask("/api/panel/state", { headers: { cookie } })).status).toBe(200);
	// The sign-in page shows though a session is there, and a fresh sign-in opens what was refused.
	const page = await w.ask("/sign-in?again=1&next=%2Fpanel%2Fsettings", { headers: { cookie } });
	expect(page.status).toBe(200);
	expect(await page.text()).toContain("fresh sign-in");
	const fresh = await signIn(w, "zoe@example.com", "/panel/settings");
	expect((await w.ask(grantPath, json(fresh, "PUT", full))).status).toBe(204);
	expect((await w.ask(grantPath, json(cookie, "PUT", { ...full, rules: { days: 7 } }))).status).toBe(403);
});

test("a yes in the panel while agents are paused sends nothing, and the send keeps waiting", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");
	const { made } = await withAgent(w, cookie, "ask");
	const agent = mcpClient(atMcp(w), { authorization: `Bearer ${made.key}` });
	const draft = await agent.call("draft_mail", { mailbox: "me@example.com", to: ["ada@there.example"], subject: "Lunch", body: "Friday at noon?" });
	await agent.call("send_mail", { mailbox: "me@example.com", draft: draft.draft });
	const [waiting] = ((await (await w.ask("/api/panel/asks", { headers: { cookie } })).json()) as AsksPage).rows;
	await w.ask("/api/panel/pause", json(cookie, "POST", { paused: true }));
	const held = await w.ask(`/api/panel/asks/${waiting?.id}`, json(cookie, "POST", { yes: true }));
	expect(held.status).toBe(409);
	expect(((await held.json()) as { error: string }).error).toBe("paused");
	expect(w.jmap.sent).toEqual([]);
	await w.ask("/api/panel/pause", json(cookie, "POST", { paused: false }));
	expect(await (await w.ask(`/api/panel/asks/${waiting?.id}`, json(cookie, "POST", { yes: true }))).json()).toEqual({ state: "sent", reason: null });
});

test("the MCP endpoints turn away another site's page, another host's name, and a body past the limit only after the key held", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");
	const { made } = await withAgent(w, cookie, "read");
	const manager = (await (await w.ask("/api/panel/managers", json(cookie, "POST", { name: "Orchestrator", may: "look", expiresAt: null }))).json()) as NewManager;
	const large = "x".repeat(1_000_001);
	for (const [path, key] of [["/mcp", made.key], ["/mcp/manage", manager.key]] as const) {
		const post = (at: string, headers: Record<string, string>, body = "{}") => app.fetch(new Request(`${at}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body }), w.env);
		const keyed = { authorization: `Bearer ${key}` };
		// A browser names the page that posts; a program sends no Origin.
		const foreign = await post(SITE, { ...keyed, origin: "https://evil.example" });
		expect(foreign.status).toBe(403);
		expect(await foreign.json()).toEqual({ error: "forbidden_origin" });
		expect((await post(SITE, { ...keyed, origin: "null" })).status).toBe(403);
		expect((await post(SITE, { ...keyed, origin: SITE })).status).not.toBe(403);
		expect((await post("http://rebound.example:8787", keyed)).status).toBe(421);
		// Without a key that holds, the answer is the same whatever the body: its size is looked at only for a caller that signed in.
		expect((await post(SITE, {}, large)).status).toBe(401);
		expect((await post(SITE, { authorization: "Bearer mvk_wrong" }, large)).status).toBe(401);
		expect((await post(SITE, keyed, large)).status).toBe(413);
		expect((await post(SITE, keyed, "x".repeat(1000))).status).not.toBe(413);
	}
	const browser = mcpClient(atMcp(w), { authorization: `Bearer ${made.key}`, origin: SITE });
	expect(await browser.tools()).toContain("search_mail");
});

test("nothing this code answers is kept by a browser or a proxy", async () => {
	const w = world();
	const cookie = await signIn(w, "zoe@example.com");
	const answers: [string, RequestInit][] = [
		["/api/panel/state", { headers: { cookie } }],
		["/api/panel/agents/nobody", { headers: { cookie } }],
		["/api/panel/agents", json(cookie, "POST", { name: "Helper" })],
		["/api/panel/managers", json(cookie, "POST", { name: "Orchestrator", may: "look", expiresAt: null })],
		["/api/panel/asks/none", json(cookie, "POST", { yes: true })],
		["/api/panel/agents", json(cookie, "POST", { name: "" })],
		["/api/panel/state", {}],
		["/panel", { headers: { cookie } }],
		["/consent", { headers: { cookie } }],
		["/sign-in", {}],
		["/mcp", { method: "POST", body: "{}" }],
		["/mcp/manage", { method: "POST", body: "{}" }],
		["/file/not-a-token", {}],
		["/no-such-page", {}],
	];
	for (const [path, init] of answers) expect(`${path} ${(await w.ask(path, init)).headers.get("cache-control")}`).toBe(`${path} no-store`);
});
