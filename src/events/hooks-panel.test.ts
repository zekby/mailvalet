// An agent's webhooks as the panel lists them, by host only and never with the secret, and ending one from the panel with every
// post of it that waits to go again.
import { expect, test } from "bun:test";
import type { Shim } from "../testing/d1.ts";
import { type Client, rig, USER } from "../testing/mcp.ts";
import { hooksOfAgent, keepRetry, revokeHook } from "./hooks.ts";
import { HOOKED } from "./model.ts";

const SECRET = `whsec_${Buffer.alloc(32, 5).toString("base64")}`;
const HOOK = "https://agent.example/hook?token=kept-out";

const subscribe = (client: Client, mailbox: string) => client.rpc("events/subscribe", { name: HOOKED, arguments: { mailbox }, delivery: { mode: "webhook", url: HOOK, secret: SECRET } });
const retry = (subscriptionId: string) => ({ subscriptionId, createdAt: Date.now(), webhookId: `msg_${subscriptionId}`, body: "{}", attempts: 1, delayMs: 0 });
const retries = (db: Shim): string[] => (db.sqlite.prepare("SELECT redelivery FROM hook_retry").all() as { redelivery: string }[]).map((row) => (JSON.parse(row.redelivery) as { subscriptionId: string }).subscriptionId);

test("an agent's live webhooks are listed with their mailbox, event, times and host, never the secret or the path", async () => {
	const r = await rig("read");
	const made = (await subscribe(r, r.mailbox)).result as { id: string };
	const [listed, ...more] = await hooksOfAgent(r.env, USER, "agent", Date.now());
	expect(more).toEqual([]);
	expect(listed).toMatchObject({ id: made.id, mailboxId: r.mailbox, mailbox: "me@example.com", name: HOOKED, host: "agent.example" });
	expect(listed?.expiresAt).toBeGreaterThan(listed?.createdAt ?? Infinity);
	expect(listed?.expiresAt).toBeLessThan(Date.now() / 1000 + 2 * 3600);
	for (const kept of [SECRET, "token=kept-out", "/hook"]) expect(JSON.stringify(listed)).not.toContain(kept);
	expect(await hooksOfAgent(r.env, USER, "another", Date.now())).toEqual([]);
	expect(await hooksOfAgent(r.env, USER, "agent", Date.now() + 2 * 3600 * 1000)).toEqual([]);
});

test("revoking a webhook ends it with the posts it had waiting, and only the person's own agent's", async () => {
	const r = await rig("read");
	const made = (await subscribe(r, r.mailbox)).result as { id: string };
	await keepRetry(r.db, retry(made.id));
	await keepRetry(r.db, retry("someone-elses"));
	expect(await revokeHook(r.db, USER, "another", made.id)).toBe(false);
	expect(await revokeHook(r.db, "u2", "agent", made.id)).toBe(false);
	expect(retries(r.db).sort()).toEqual([made.id, "someone-elses"].sort());
	expect(await revokeHook(r.db, USER, "agent", made.id)).toBe(true);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM hook").get()).toEqual({ n: 0 });
	expect(retries(r.db)).toEqual(["someone-elses"]);
	expect(await revokeHook(r.db, USER, "agent", made.id)).toBe(false);
	// A revoked webhook hears nothing more.
	r.jmap.add({ id: "after" });
	await r.watch();
	await r.watch();
	expect(r.posts).toEqual([]);
});
