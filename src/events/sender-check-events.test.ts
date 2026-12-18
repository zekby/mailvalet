// New-mail events under a sender rule on a mailbox whose server's results Mailvalet does not trust: a poll or a watcher run lists
// no more new mail than it can check (src/events/room.ts), so mail past its budget is told by a later one, never skipped. Posts
// that wait to go again are checked within a run's budget too (src/events/retry.ts): the rest wait for the next run.
import { beforeAll, expect, test } from "bun:test";
import type { Address } from "../mail/model.ts";
import { CHECKS_MAX, WORK_LOOKUPS_MAX } from "../mail/sender-check.ts";
import { NOW, type Rig, rig } from "../testing/mcp.ts";
import { mailsFrom, SHOP, SHOP_RULE, type ShopMail, shopMail, withRaws } from "../testing/signed.ts";
import { HOOKED, RECEIVED } from "./model.ts";
import { watch } from "./watch.ts";

const SECRET = `whsec_${Buffer.alloc(32, 3).toString("base64")}`;
const INBOX_HOOK = "https://agent.example/inbox";
const BILLS_HOOK = "https://agent.example/bills";
const MINUTE = 60;
/** Senders of their own domains, each with a DMARC tree walk of five labels: a check asks DNS six questions, three only its own. */
const FAR = Array.from({ length: CHECKS_MAX + 2 }, (_, at) => `mail.shop${at}.example.co.uk`);

let shop: ShopMail;
let far: Awaited<ReturnType<typeof mailsFrom>>;

beforeAll(async () => {
	shop = await shopMail();
	far = await mailsFrom(FAR);
});

type Polled = { events: { data: { mail: string } }[]; cursor: string; hasMore: boolean };

/** The fake server with no authserv-id trusted, whole mails and DNS for the shop and FAR, and a grant for mail from them. */
async function untrusted() {
	const r = await rig("read", { from: [...SHOP_RULE, ...FAR.map((domain) => `*@${domain}`)] }, { TRUSTED_AUTHSERV_IDS: "" });
	const raws = withRaws(r.jmap, new Map([...shop.records, ...far.records]));
	let minute = 0;
	/** Mail `id` in `folder` from `from`, whole as `signed`, each one received a minute after the one before. */
	const add = (id: string, folder: string, from: Address[], signed: string) => {
		r.jmap.add({ id, mailboxIds: { [folder]: true }, from, receivedAt: new Date(Date.UTC(2026, 10, 10, 10, minute++)).toISOString() });
		raws.put(id, signed);
	};
	const addFar = (prefix: string, count: number): string[] =>
		Array.from({ length: count }, (_, at) => {
			add(`${prefix}${String(at).padStart(2, "0")}`, "inbox", [{ name: "Shop", email: `orders@${FAR[at]}` }], far.signed[at] ?? "");
			return `${prefix}${String(at).padStart(2, "0")}`;
		});
	const addShop = (prefix: string, folder: string, count: number): string[] =>
		Array.from({ length: count }, (_, at) => {
			add(`${prefix}${String(at).padStart(2, "0")}`, folder, SHOP, shop.signed);
			return `${prefix}${String(at).padStart(2, "0")}`;
		});
	return { r, raws, addFar, addShop };
}

const poll = async (r: Rig, cursor: string | null) =>
	(await r.rpc("events/poll", { name: RECEIVED, arguments: { mailbox: r.mailbox }, ...(cursor === null ? {} : { cursor }) })).result as unknown as Polled;
const hook = (r: Rig, args: Record<string, unknown>, url: string) =>
	r.rpc("events/subscribe", { name: HOOKED, arguments: { mailbox: r.mailbox, ...args }, delivery: { mode: "webhook", url, secret: SECRET } });
/** The mails posted to `url`, sorted: posts go out side by side. */
const mailsOf = (r: Rig, url: string) =>
	r.posts
		.filter((post) => post.url === url && post.data)
		.map((post) => (post.data as { mail: string }).mail)
		.sort();

test("a poll lists no more new mail than it checks, each of its own domain, says more waits, and the next poll tells the rest", async () => {
	const { r, raws, addFar } = await untrusted();
	const start = await poll(r, null);
	const ids = addFar("f", CHECKS_MAX + 2);
	const first = await poll(r, start.cursor);
	expect(first.events.map((event) => event.data.mail)).toEqual(ids.slice(0, CHECKS_MAX));
	expect(first.hasMore).toBe(true);
	expect(raws.reads()).toBe(CHECKS_MAX);
	expect(new Set(raws.asked).size).toBe(raws.asked.length);
	expect(raws.asked.length).toBeLessThanOrEqual(WORK_LOOKUPS_MAX);
	const next = await poll(r, first.cursor);
	expect(next.events.map((event) => event.data.mail)).toEqual(ids.slice(CHECKS_MAX));
	expect(next.hasMore).toBe(false);
	expect(raws.reads()).toBe(CHECKS_MAX + 2);
});

/** Watcher runs `from` to `to` minutes after NOW: the folder that comes first changes each minute. Each run's reads and DNS questions. */
async function runs(r: Rig, raws: ReturnType<typeof withRaws>, from: number, to: number): Promise<{ reads: number; asked: number }[]> {
	const spent: { reads: number; asked: number }[] = [];
	for (let at = from; at <= to; at += 1) {
		const reads = raws.reads();
		const asked = raws.asked.length;
		await watch(r.env, NOW + at * MINUTE);
		spent.push({ reads: raws.reads() - reads, asked: raws.asked.length - asked });
	}
	return spent;
}

test("folders checked for a sender rule share a run: one with much new mail leaves the other its part, and the rest comes next run", async () => {
	const { r, raws, addShop } = await untrusted();
	await hook(r, {}, INBOX_HOOK);
	await hook(r, { folder: "bills" }, BILLS_HOOK);
	await runs(r, raws, 0, 0);
	const inbox = addShop("a", "inbox", CHECKS_MAX + 2);
	const bills = addShop("b", "bills", 3);
	// Minute 1: the inbox comes first and takes half of what the run can check.
	expect(await runs(r, raws, 1, 1)).toEqual([{ reads: Math.ceil(CHECKS_MAX / 2) + bills.length, asked: expect.any(Number) }]);
	expect(mailsOf(r, INBOX_HOOK)).toEqual(inbox.slice(0, Math.ceil(CHECKS_MAX / 2)));
	expect(mailsOf(r, BILLS_HOOK)).toEqual(bills);
	await runs(r, raws, 2, 2);
	expect(mailsOf(r, INBOX_HOOK)).toEqual(inbox);
	expect(mailsOf(r, BILLS_HOOK)).toEqual(bills);
});

test("senders that cost a check more DNS stay within each run's budget, and no folder's cursor passes mail a run did not check", async () => {
	const { r, raws, addFar, addShop } = await untrusted();
	await hook(r, {}, INBOX_HOOK);
	await hook(r, { folder: "bills" }, BILLS_HOOK);
	await runs(r, raws, 0, 0);
	const inbox = addFar("f", CHECKS_MAX + 2);
	const bills = addShop("b", "bills", CHECKS_MAX);
	// Minute 1: the inbox takes half of the run; the bills folder, with more new mail than the half left, keeps its cursor before it.
	const first = await runs(r, raws, 1, 1);
	expect(mailsOf(r, INBOX_HOOK)).toEqual(inbox.slice(0, Math.ceil(CHECKS_MAX / 2)));
	const spent = [...first, ...(await runs(r, raws, 2, 4))];
	for (const run of spent) {
		expect(run.reads).toBeLessThanOrEqual(CHECKS_MAX);
		expect(run.asked).toBeLessThanOrEqual(WORK_LOOKUPS_MAX);
	}
	expect(mailsOf(r, INBOX_HOOK)).toEqual(inbox);
	expect(mailsOf(r, BILLS_HOOK)).toEqual(bills);
});

test("posts that wait to go again are checked within a run's budget: the rest stay for the next run, never dropped", async () => {
	const { r, raws, addShop } = await untrusted();
	const waiting = () => (r.db.sqlite.prepare("SELECT count(*) AS n FROM hook_retry").get() as { n: number }).n;
	await hook(r, {}, INBOX_HOOK);
	await runs(r, raws, 0, 0);
	const sent = addShop("a", "inbox", CHECKS_MAX + 2);
	// No first post gets a yes: minute 1 tells CHECKS_MAX of the mails, minute 2 the rest, and each post waits to go again.
	r.hookAnswers.status = 500;
	await runs(r, raws, 1, 2);
	expect(mailsOf(r, INBOX_HOOK)).toEqual(sent);
	expect(waiting()).toBe(sent.length);
	r.hookAnswers.status = 200;
	r.db.sqlite.prepare("UPDATE hook_retry SET due_at = 0").run();
	expect(await runs(r, raws, 3, 3)).toEqual([{ reads: CHECKS_MAX, asked: expect.any(Number) }]);
	expect(mailsOf(r, INBOX_HOOK).length).toBe(sent.length + CHECKS_MAX);
	expect(waiting()).toBe(sent.length - CHECKS_MAX);
	expect(await runs(r, raws, 4, 4)).toEqual([{ reads: sent.length - CHECKS_MAX, asked: expect.any(Number) }]);
	expect(mailsOf(r, INBOX_HOOK)).toEqual([...sent, ...sent].sort());
	expect(waiting()).toBe(0);
});
