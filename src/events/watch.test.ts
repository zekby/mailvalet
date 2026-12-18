// The watcher's own rules against the fake mail server: a post that waits to go again is checked against the grant as it is
// then, and every watched mailbox gets its turn.
import { expect, test } from "bun:test";
import { setPaused } from "../auth/account.ts";
import { NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { HOOKED } from "./model.ts";
import { MAILBOXES_A_RUN, turnOf } from "./watch.ts";

const SECRET = `whsec_${Buffer.alloc(32, 3).toString("base64")}`;
const HOOK = "https://agent.example/hook";

const mailsOf = (r: Rig) => r.posts.filter((post) => post.data).map((post) => (post.data as { mail: string }).mail);
const makeDue = (r: Rig) => r.db.sqlite.prepare("UPDATE hook_retry SET due_at = 0").run();
const waiting = (r: Rig) => r.db.sqlite.prepare("SELECT count(*) AS n FROM hook_retry").get();

/** A webhook on the mailbox whose first post of the mail `new` got no yes, so one post waits to go again. */
async function withWaitingPost(): Promise<Rig> {
	const r = await rig("read");
	await r.rpc("events/subscribe", { name: HOOKED, arguments: { mailbox: r.mailbox }, delivery: { mode: "webhook", url: HOOK, secret: SECRET } });
	await r.watch();
	r.jmap.add({ id: "new" });
	r.hookAnswers.status = 500;
	await r.watch();
	r.hookAnswers.status = 200;
	expect(mailsOf(r)).toEqual(["new"]);
	expect(waiting(r)).toEqual({ n: 1 });
	return r;
}

test("a post that waits to go again is held back while agents are paused, and goes after", async () => {
	const r = await withWaitingPost();
	await setPaused(r.db, USER, true, NOW);
	makeDue(r);
	await r.watch();
	expect(mailsOf(r)).toEqual(["new"]);
	expect(waiting(r)).toEqual({ n: 1 });
	await setPaused(r.db, USER, false, NOW);
	makeDue(r);
	await r.watch();
	expect(mailsOf(r)).toEqual(["new", "new"]);
	expect(waiting(r)).toEqual({ n: 0 });
});

test("a post that waits to go again is dropped once the grant hides its mail", async () => {
	const r = await withWaitingPost();
	await r.grant("read", { from: ["boss@work.example"] });
	makeDue(r);
	await r.watch();
	expect(mailsOf(r)).toEqual(["new"]);
	expect(waiting(r)).toEqual({ n: 0 });
});

test("a post that waits to go again is dropped when its agent loses the mailbox", async () => {
	const r = await withWaitingPost();
	await r.grant("codes");
	makeDue(r);
	await r.watch();
	expect(mailsOf(r)).toEqual(["new"]);
	expect(waiting(r)).toEqual({ n: 0 });
});

test("every watched mailbox gets its turn, however many there are", () => {
	const ids = Array.from({ length: 50 }, (_, n) => `box${String(n).padStart(2, "0")}`);
	const runs = [0, 60, 120, 180, 240].map((now) => turnOf(ids, now));
	for (const run of runs) expect(new Set(run).size).toBe(MAILBOXES_A_RUN);
	expect(new Set(runs.flat()).size).toBe(ids.length);
	expect(turnOf(["b", "a"], 0)).toEqual(["a", "b"]);
});
