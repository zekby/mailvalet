// src/core/metrics.ts in the whole Worker: a registration, a new account, and a grant given on /consent or in the panel are
// counted with fixed names only, and a grant is counted only where it landed.
import { expect, test } from "bun:test";
import { answerConsent } from "../grants/consent.ts";
import type { NewAgent } from "../panel/types.ts";
import { BROWSER, carriedOf, codeSignIn, cookieOf, form, json, OURS, signIn, startAgent, world } from "../testing/app.ts";
import { addUser, createD1 } from "../testing/d1.ts";
import { addMailbox } from "../testing/grants.ts";
import { PASSWORD } from "../testing/jmap.ts";
import { NOW, testEnv } from "../testing/mcp.ts";

/** A dataset that keeps what it is given. */
function recorder(): AnalyticsEngineDataset & { points: AnalyticsEngineDataPoint[] } {
	const points: AnalyticsEngineDataPoint[] = [];
	return { points, writeDataPoint: (point) => void points.push(point ?? {}) };
}

const of = (metrics: ReturnType<typeof recorder>, event: string): unknown[][] => metrics.points.filter((point) => point.blobs?.[0] === event).map((point) => point.blobs?.slice(1) ?? []);

test("a registration is counted by the name better-auth kept, and a refused one is not", async () => {
	const METRICS = recorder();
	const w = world({ METRICS });
	const register = (body: Record<string, unknown>) => w.ask("/api/auth/oauth2/register", { method: "POST", headers: { "content-type": "application/json", ...BROWSER }, body: JSON.stringify(body) });
	expect((await register({ redirect_uris: ["http://localhost:9/cb"], token_endpoint_auth_method: "none", client_name: "Claude Code" })).status).toBe(201);
	expect((await register({ redirect_uris: "not a list", client_name: "Cursor" })).ok).toBe(false);
	expect(of(METRICS, "client_registered")).toEqual([["claude-code", ""]]);
});

test("a new account is counted once, by how it signed in", async () => {
	const METRICS = recorder();
	const w = world({ METRICS });
	await signIn(w, "zoe@example.com");
	await signIn(w, "zoe@example.com");
	expect(of(METRICS, "account_created")).toEqual([["code", ""]]);
});

test("a grant given on /consent and one set in the panel are counted with their level and agent kind", async () => {
	const METRICS = recorder();
	const w = world({ METRICS });
	const cookie0 = await signIn(w, "zoe@example.com");
	const mailbox = ((await (await w.ask("/api/panel/mailboxes", json(cookie0, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string }).id;
	const { login } = await startAgent(w);
	const done = await codeSignIn(w, "zoe@example.com", { next: "/panel", oauth_query: carriedOf(await (await w.ask(login)).text()) });
	const cookie = cookieOf(done);
	const consentAt = done.headers.get("location") ?? "";
	const fields = { oauth_query: consentAt.slice("/consent?".length), accept: "yes", ends: "keep", [`level:${mailbox}`]: "read" };
	const answer = await w.ask("/consent", { ...form(fields), headers: { ...OURS, cookie, "content-type": "application/x-www-form-urlencoded" } });
	expect(new URL(answer.headers.get("location") ?? "").searchParams.get("code")).toBeTruthy();

	const made = (await (await w.ask("/api/panel/agents", json(cookie, "POST", { name: "Inbox helper" }))).json()) as NewAgent;
	expect((await w.ask(`/api/panel/agents/${made.clientId}/grants/${mailbox}`, json(cookie, "PUT", { level: "ask", rules: {}, expiresAt: null }))).status).toBe(204);
	expect((await w.ask(`/api/panel/agents/${made.clientId}/grants/nope`, json(cookie, "PUT", { level: "full", rules: {}, expiresAt: null }))).status).toBe(404);
	expect(of(METRICS, "grant_set")).toEqual([
		["read", "oauth"],
		["ask", "key"],
	]);
	expect(JSON.stringify(METRICS.points)).not.toContain(mailbox);
	expect(JSON.stringify(METRICS.points)).not.toContain("@");
});

test("consent counts the grants that landed, not the ones asked for", async () => {
	const METRICS = recorder();
	const db = createD1();
	addUser(db, "u1");
	addUser(db, "u2");
	addMailbox(db, "u1", "mine");
	addMailbox(db, "u2", "theirs");
	const env = testEnv(db, { METRICS });
	const grants = [
		{ mailboxId: "mine", level: "read", rules: {}, expiresAt: null },
		{ mailboxId: "theirs", level: "full", rules: {}, expiresAt: null },
	] as const;
	const consent = async () => ({ url: "http://localhost:9/cb?code=c1&state=s1" });
	expect(await answerConsent(env, "u1", "agent", [...grants], consent, NOW)).toBe("http://localhost:9/cb?code=c1&state=s1");
	expect(of(METRICS, "grant_set")).toEqual([["read", "oauth"]]);
});
