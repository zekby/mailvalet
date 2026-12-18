// New mail as MCP events against the fake mail server: what a poll gives and what gates it, and how a webhook is made, told by the
// watcher, tried again, and ended. An event names a mail by id; what a grant hides never becomes one.
import { expect, test } from "bun:test";
import { setPaused } from "../auth/account.ts";
import { type Client, NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { HOOKS_MAX } from "./hooks.ts";
import { HOOKED, RECEIVED } from "./model.ts";

const SECRET = `whsec_${Buffer.alloc(32, 3).toString("base64")}`;
const HOOK = "https://agent.example/hook";
const FORBIDDEN = "-32024";

type Polled = { events: { eventId: string; name: string; data: { mailbox: string; mail: string } }[]; cursor: string; truncated: boolean; hasMore: boolean };

const poll = async (client: Client, args: Record<string, unknown>, cursor: string | null = null, maxEvents?: number) =>
	(await client.rpc("events/poll", { name: RECEIVED, arguments: args, ...(cursor === null ? {} : { cursor }), ...(maxEvents ? { maxEvents } : {}) })).result as unknown as Polled;
const hook = (client: Client, args: Record<string, unknown>, url = HOOK) => client.rpc("events/subscribe", { name: HOOKED, arguments: args, delivery: { mode: "webhook", url, secret: SECRET } });
const mailsOf = (posts: Rig["posts"], url = HOOK) => posts.filter((post) => post.url === url && post.data).map((post) => (post.data as { mail: string }).mail);

test("both events are listed, each with the one way it is told", async () => {
	const r = await rig("read");
	const listed = (await r.rpc("events/list")).result.events as { name: string; delivery: string[] }[];
	expect(listed.map((one) => [one.name, one.delivery])).toEqual([[RECEIVED, ["poll"]], [HOOKED, ["webhook"]]]);
});

test("a poll gives what came since its cursor, by id, inside the rules", async () => {
	const r = await rig("read", { from: ["*@sender.example"] });
	r.jmap.add({ id: "before" });
	const start = await poll(r, { mailbox: r.mailbox });
	expect(start).toMatchObject({ events: [], truncated: false });
	r.jmap.add({ id: "second", receivedAt: "2026-11-10T12:00:00Z" });
	r.jmap.add({ id: "first", receivedAt: "2026-11-10T11:00:00Z" });
	r.jmap.add({ id: "binned", mailboxIds: { trash: true } });
	r.jmap.add({ id: "stranger", from: [{ name: null, email: "x@elsewhere.example" }] });
	r.jmap.add({ id: "forged", verified: false });
	r.jmap.add({ id: "code", subject: "Your verification code", text: "Your verification code is 482913." });
	const next = await poll(r, { mailbox: "me@example.com" }, start.cursor);
	expect(next.events.map((event) => event.data)).toEqual([{ mailbox: r.mailbox, mail: "first" }, { mailbox: r.mailbox, mail: "second" }]);
	expect(next.events[0]).toMatchObject({ name: RECEIVED, eventId: `${r.mailbox}:first` });
	// A poll that met only hidden mail writes no record: its timing would tell that something came.
	r.jmap.add({ id: "code2", subject: "Your verification code", text: "Your verification code is 731204." });
	expect((await poll(r, { mailbox: r.mailbox }, next.cursor)).events).toEqual([]);
	// The record keeps ids and counts, with what the grant kept back, and a poll is a call of the person's day.
	const rows = (r.db.sqlite.prepare("SELECT tool, outcome, detail FROM activity").all() as { tool: string; outcome: string; detail: string }[]).map((row) => ({ ...row, detail: JSON.parse(row.detail) }));
	expect(rows).toEqual([{ tool: RECEIVED, outcome: "done", detail: { mails: ["first", "second"], count: 2, shield: { unverified: 1, codes: 1 } } }]);
	expect(r.db.sqlite.prepare("SELECT calls FROM usage_day WHERE user_id = ?1").get(USER)).toEqual({ calls: 3 });
});

test("a poll reads a long list a page at a time, and starts again when the server forgot the cursor", async () => {
	const r = await rig("read");
	const start = await poll(r, { mailbox: r.mailbox });
	for (const id of ["a", "b", "c"]) r.jmap.add({ id });
	const page = await poll(r, { mailbox: r.mailbox }, start.cursor, 2);
	expect(page.events.map((event) => event.data.mail)).toEqual(["a", "b"]);
	expect(page.hasMore).toBe(true);
	expect((await poll(r, { mailbox: r.mailbox }, page.cursor, 2)).events.map((event) => event.data.mail)).toEqual(["c"]);
	r.jmap.forgotten = 2;
	const lost = await poll(r, { mailbox: r.mailbox }, start.cursor);
	expect(lost).toMatchObject({ events: [], truncated: true });
	// The cursor is sealed: the server's own ("3", its count of mail) never reaches the agent.
	expect(lost.cursor).not.toBe("3");
	expect(lost.cursor.length).toBeGreaterThan(20);
	expect((await poll(r, { mailbox: r.mailbox }, lost.cursor)).cursor).not.toBe(lost.cursor);
});

test("a poll takes only a cursor sealed for this agent, mailbox and folder", async () => {
	const r = await rig("read", { folders: ["inbox", "bills"] });
	const inbox = await poll(r, { mailbox: r.mailbox });
	await expect(poll(r, { mailbox: r.mailbox }, "3")).rejects.toThrow("No such cursor");
	await expect(poll(r, { mailbox: r.mailbox, folder: "bills" }, inbox.cursor)).rejects.toThrow("No such cursor");
	expect((await poll(r, { mailbox: r.mailbox }, inbox.cursor)).events).toEqual([]);
});

test("a poll is gated as a reading tool is: by level, folder rule, pause and grant", async () => {
	const r = await rig("codes");
	await expect(poll(r, { mailbox: r.mailbox })).rejects.toThrow(FORBIDDEN);
	await r.grant("read", { folders: ["bills"] });
	await expect(poll(r, { mailbox: r.mailbox })).rejects.toThrow("No such folder");
	const bills = await poll(r, { mailbox: r.mailbox, folder: "Invoices" });
	r.jmap.add({ id: "bill", mailboxIds: { bills: true } });
	r.jmap.add({ id: "in" });
	expect((await poll(r, { mailbox: r.mailbox, folder: "bills" }, bills.cursor)).events.map((event) => event.data.mail)).toEqual(["bill"]);
	await setPaused(r.db, USER, true, NOW);
	await expect(poll(r, { mailbox: r.mailbox, folder: "bills" })).rejects.toThrow("paused");
	await setPaused(r.db, USER, false, NOW);
	await r.grant(null);
	await expect(poll(r, { mailbox: r.mailbox })).rejects.toThrow("No such mailbox");
});

test("a webhook is kept sealed and told of new mail by the watcher, by id", async () => {
	const r = await rig("read");
	const made = (await hook(r, { mailbox: r.mailbox })).result;
	expect(r.challenged).toEqual([HOOK]);
	const row = r.db.sqlite.prepare("SELECT id, user_id, client_id, mailbox_id, name, record FROM hook").get() as Record<string, string>;
	expect(row).toMatchObject({ id: made.id, user_id: USER, client_id: "agent", mailbox_id: r.mailbox, name: HOOKED });
	expect(row.record).not.toContain("agent.example");
	expect(row.record).not.toContain(SECRET);
	r.jmap.add({ id: "early" });
	// The first look only finds where the folder is now; a webhook hears what comes after.
	await r.watch();
	expect(r.posts).toEqual([]);
	r.jmap.add({ id: "new" });
	r.jmap.add({ id: "binned", mailboxIds: { trash: true } });
	await r.watch();
	expect(r.posts).toMatchObject([{ url: HOOK, name: HOOKED, eventId: `${r.mailbox}:new`, data: { mailbox: r.mailbox, mail: "new" } }]);
	await r.watch();
	expect(r.posts.length).toBe(1);
	expect(r.db.sqlite.prepare("SELECT tool, detail FROM activity").all()).toEqual([{ tool: HOOKED, detail: JSON.stringify({ mails: ["new"], count: 1 }) }]);
	// Asking again keeps the same webhook; taking it back removes it.
	expect((await hook(r, { mailbox: r.mailbox })).result.id).toBe(made.id);
	await r.rpc("events/unsubscribe", { name: HOOKED, arguments: { mailbox: r.mailbox }, delivery: { mode: "webhook", url: HOOK } });
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM hook").get()).toEqual({ n: 0 });
});

test("no address is posted to for an agent that may not read the mailbox", async () => {
	const r = await rig("codes");
	await expect(hook(r, { mailbox: r.mailbox })).rejects.toThrow(FORBIDDEN);
	await expect(hook(r, { mailbox: "nobody@example.com" })).rejects.toThrow("No such mailbox");
	await r.grant("read");
	await setPaused(r.db, USER, true, NOW);
	await expect(hook(r, { mailbox: r.mailbox })).rejects.toThrow("paused");
	expect(r.challenged).toEqual([]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM hook").get()).toEqual({ n: 0 });
});

test("each webhook hears only what its own agent's grant shows", async () => {
	const r = await rig("read");
	const narrow = await r.agent("narrow", "read", { from: ["boss@work.example"] });
	await hook(r, { mailbox: r.mailbox });
	await hook(narrow, { mailbox: r.mailbox }, "https://narrow.example/hook");
	await r.watch();
	r.jmap.add({ id: "friend" });
	r.jmap.add({ id: "boss", from: [{ name: null, email: "boss@work.example" }] });
	await r.watch();
	expect(mailsOf(r.posts).sort()).toEqual(["boss", "friend"]);
	expect(mailsOf(r.posts, "https://narrow.example/hook")).toEqual(["boss"]);
});

test("a webhook hears nothing while agents are paused, and ends when its agent loses the mailbox", async () => {
	const r = await rig("read");
	await hook(r, { mailbox: r.mailbox });
	await r.watch();
	await setPaused(r.db, USER, true, NOW);
	r.jmap.add({ id: "while-paused" });
	await r.watch();
	expect(r.posts).toEqual([]);
	await setPaused(r.db, USER, false, NOW);
	await r.grant("codes");
	await r.watch();
	expect(r.posts).toMatchObject([{ type: "terminated", error: { code: Number(FORBIDDEN) } }]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM hook").get()).toEqual({ n: 0 });
	// A webhook asked for again later starts from then: nothing of the time between is posted.
	await r.grant("read");
	await hook(r, { mailbox: r.mailbox });
	await r.watch();
	expect(mailsOf(r.posts)).toEqual([]);
});

test("a post that got no yes is kept and goes again when it is due", async () => {
	const r = await rig("read");
	await hook(r, { mailbox: r.mailbox });
	await r.watch();
	r.jmap.add({ id: "new" });
	r.hookAnswers.status = 500;
	await r.watch();
	expect(mailsOf(r.posts)).toEqual(["new"]);
	const kept = r.db.sqlite.prepare("SELECT redelivery FROM hook_retry").all() as { redelivery: string }[];
	expect(kept.length).toBe(1);
	expect(kept[0]?.redelivery).not.toContain(SECRET);
	// Not due yet: the next run leaves it.
	await r.watch();
	expect(mailsOf(r.posts)).toEqual(["new"]);
	r.db.sqlite.prepare("UPDATE hook_retry SET due_at = 0").run();
	r.hookAnswers.status = 200;
	await r.watch();
	expect(mailsOf(r.posts)).toEqual(["new", "new"]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM hook_retry").get()).toEqual({ n: 0 });
});

test("a person's agents hold a limited number of webhooks", async () => {
	const r = await rig("read");
	// One host each: the SDK proves only so many addresses of one host a minute.
	for (let n = 0; n < HOOKS_MAX; n++) await hook(r, { mailbox: r.mailbox }, `https://agent${n}.example/hook`);
	await expect(hook(r, { mailbox: r.mailbox }, "https://more.example/hook")).rejects.toThrow("webhooks");
	// One it already holds is kept alive all the same.
	await hook(r, { mailbox: r.mailbox }, "https://agent0.example/hook");
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM hook").get()).toEqual({ n: HOOKS_MAX });
});
