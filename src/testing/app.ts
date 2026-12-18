// The whole Worker for tests, as a browser meets it: a fresh copy, its forms, a code sign-in and an agent's OAuth start.
import { expect, spyOn } from "bun:test";
import type { Env } from "../core/env.ts";
import { handlers as app } from "../index.ts";
import { createD1 } from "./d1.ts";
import { fakeJmap } from "./jmap.ts";
import { testEnv } from "./mcp.ts";

export const SITE = "http://localhost:8787";
export const OURS = { "sec-fetch-site": "same-origin" };

/** A fresh copy of the Worker on an empty database, with a fake JMAP server. */
export function world(extra: Partial<Env> = {}) {
	const db = createD1();
	const ASSETS = { fetch: async () => new Response('<!doctype html><div id="root"></div>', { headers: { "content-type": "text/html" } }) };
	const env = testEnv(db, { PUBLIC_URL: SITE, ASSETS: ASSETS as unknown as Fetcher, ...extra });
	const jmap = fakeJmap();
	const ask = (path: string, init: RequestInit = {}) => app.fetch(new Request(`${SITE}${path}`, init), env);
	return { db, env, jmap, ask };
}

export const BROWSER = { "user-agent": "TestBrowser/1", "x-forwarded-for": "203.0.113.7", "cf-connecting-ip": "203.0.113.7" };
export const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { ...OURS, ...BROWSER, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

export type World = ReturnType<typeof world>;

/** Signs `email` in through the two forms; the session cookie. The code is read from the log a local run prints it to. */
export async function signIn(w: World, email: string, next = "/panel"): Promise<string> {
	const done = await codeSignIn(w, email, { next });
	expect(done.headers.get("location")).toBe(next);
	return cookieOf(done);
}

export const cookieOf = (response: Response): string => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

/** The two forms of a code sign-in, with what the page carries; the answer to the second. */
export async function codeSignIn(w: World, email: string, carry: Record<string, string>): Promise<Response> {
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
export async function startAgent(w: World, extra: Record<string, string> = {}): Promise<{ clientId: string; login: string }> {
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

/** The signed request the sign-in page carries in its forms. */
export const carriedOf = (page: string): string => /name="oauth_query" value="([^"]+)"/.exec(page)?.[1]?.replaceAll("&amp;", "&") ?? "";

export const json = (cookie: string, method: string, body?: unknown): RequestInit => ({ method, headers: { cookie, ...OURS, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
