import { expect, test } from "bun:test";
import { createKeyAgent } from "../../auth/agent-keys.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import type { HoldEnv } from "../../domains/hold.ts";
import { agentSeen, grantOf, grantsPage } from "./agent.ts";
import { type AsksAsk, asksPage } from "./asks.ts";
import { countsOf } from "./counts.ts";
import { type MailboxesAsk, mailboxesPage } from "./mailboxes.ts";
import { agentNames, mailboxNames, namesFor } from "./names.ts";

const DAY = 86_400;
/** Noon of a UTC day. */
const NOW = 20_000 * DAY + DAY / 2;
const SCOPE: HoldEnv = {};

/** Ada has three mailboxes and two agents, Bob one of each. m2 needs its password; no agent has access to m3 now. */
async function world() {
	const db = createD1();
	addUser(db, "ada");
	addUser(db, "bob");
	const mailbox = db.sqlite.prepare("INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, error) VALUES (?, ?, ?, '', ?, '', '', '', 'me', '', ?, ?)");
	mailbox.run("m1", "ada", "help@example.com", "https://mail.example.com/jmap", 100, null);
	mailbox.run("m2", "ada", "Billing@example.com", "imaps://imap.example.net", 300, "reconnect");
	mailbox.run("m3", "ada", "old@example.org", "https://mail.example.org", 200, null);
	mailbox.run("m9", "bob", "help@example.net", "https://mail.example.net", 0, null);
	const agent = async (userId: string, name: string) => (await createKeyAgent(db, userId, name, NOW))?.clientId ?? "";
	const desk = await agent("ada", "Desk bot");
	const sales = await agent("ada", "sales");
	const other = await agent("bob", "Desk too");
	const grant = db.sqlite.prepare(`INSERT INTO "grant" (user_id, client_id, mailbox_id, level, rules, expires_at, created_at) VALUES ('ada', ?, ?, ?, ?, ?, 0)`);
	grant.run(desk, "m1", "ask", '{"days":30}', null);
	grant.run(desk, "m2", "read", "{}", NOW + DAY);
	grant.run(sales, "m1", "full", "{}", null);
	// Past its end time: it opens nothing.
	grant.run(sales, "m3", "read", "{}", NOW - 1);
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, detail, at) VALUES ('ada', ?, ?, ?, ?, ?, ?)");
	call.run(desk, "m1", "read_mail", "done", null, NOW);
	call.run(desk, "m1", "send_mail", "done", '{"sent":true}', NOW - 60);
	call.run(desk, "m2", "search_mail", "refused", null, NOW - DAY);
	call.run(desk, null, "list_mailboxes", "done", null, NOW - 2 * DAY);
	call.run(sales, "m1", "read_mail", "done", null, NOW - 6 * DAY);
	// Before every counted day.
	call.run(desk, "m1", "read_mail", "done", null, NOW - 40 * DAY);
	return { db, desk, sales, other };
}

test("the mailboxes list searches, narrows and orders one person's mailboxes, with their agents and calls by day", async () => {
	const { db, desk, sales } = await world();
	const all: MailboxesAsk = { q: "", only: null, sort: "busiest", page: 1 };
	const found = await mailboxesPage(db, "ada", all, NOW, "UTC");
	expect(found.counts).toEqual({ all: 3, broken: 1, unused: 1 });
	expect(found.total).toBe(3);
	expect(found.rows).toEqual([
		{ id: "m1", address: "help@example.com", server: "mail.example.com", problem: null, auth: "password", createdAt: 100, agents: 2, faces: [{ clientId: desk, name: "Desk bot", keyed: true }, { clientId: sales, name: "sales", keyed: true }], inboxes: 0, calls: [1, 0, 0, 0, 0, 0, 2], outreach: {}, reached: { day: 0, hour: 0 } },
		{ id: "m2", address: "Billing@example.com", server: "imap.example.net", problem: "reconnect", auth: "password", createdAt: 300, agents: 1, faces: [{ clientId: desk, name: "Desk bot", keyed: true }], inboxes: 0, calls: [0, 0, 0, 0, 0, 1, 0], outreach: {}, reached: { day: 0, hour: 0 } },
		{ id: "m3", address: "old@example.org", server: "mail.example.org", problem: null, auth: "password", createdAt: 200, agents: 0, faces: [], inboxes: 0, calls: [0, 0, 0, 0, 0, 0, 0], outreach: {}, reached: { day: 0, hour: 0 } },
	]);
	const ids = async (ask: Partial<MailboxesAsk>) => (await mailboxesPage(db, "ada", { ...all, ...ask }, NOW, "UTC")).rows.map((row) => row.id);
	expect(await ids({ sort: "name" })).toEqual(["m2", "m1", "m3"]);
	expect(await ids({ sort: "newest" })).toEqual(["m2", "m3", "m1"]);
	expect(await ids({ q: "EXAMPLE.COM" })).toEqual(["m1", "m2"]);
	expect((await mailboxesPage(db, "ada", { ...all, q: "EXAMPLE.COM" }, NOW, "UTC")).counts).toEqual({ all: 2, broken: 1, unused: 0 });
	expect(await ids({ only: "broken" })).toEqual(["m2"]);
	expect(await ids({ only: "unused" })).toEqual(["m3"]);
	// A page past the end answers the last one.
	expect(await mailboxesPage(db, "ada", { ...all, page: 9 }, NOW, "UTC")).toMatchObject({ page: 1, rows: found.rows });
	expect((await mailboxesPage(db, "bob", all, NOW, "UTC")).rows.map((row) => row.id)).toEqual(["m9"]);
});

test("a mailbox an agent inbox lands in is not unused while an agent has access to that inbox, and says how many land in it", async () => {
	const { db, sales } = await world();
	db.sqlite
		.prepare(
			`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, via_id, folder_id)
			 VALUES ('i1', 'ada', 'bot@agents.example.com', '', 'inbox:i1', '', '', '', 'me', '', 0, 'm3', 'f')`,
		)
		.run();
	const all: MailboxesAsk = { q: "", only: null, sort: "busiest", page: 1 };
	expect((await mailboxesPage(db, "ada", all, NOW, "UTC")).rows.find((row) => row.id === "m3")).toMatchObject({ agents: 0, inboxes: 1 });
	expect((await mailboxesPage(db, "ada", all, NOW, "UTC")).counts.unused).toBe(1);
	db.sqlite.prepare(`INSERT INTO "grant" (user_id, client_id, mailbox_id, level, rules, expires_at, created_at) VALUES ('ada', ?, 'i1', 'read', '{}', NULL, 0)`).run(sales);
	expect((await mailboxesPage(db, "ada", all, NOW, "UTC")).counts.unused).toBe(0);
	expect((await mailboxesPage(db, "ada", { ...all, only: "unused" }, NOW, "UTC")).rows).toEqual([]);
});

test("an agent inbox's grant shows what it opens now: draft at most without a carrier, nothing on a domain no longer shared", async () => {
	const { db, sales } = await world();
	db.sqlite
		.prepare(
			`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, via_id, folder_id)
			 VALUES ('i1', 'ada', 'bot@agents.example.com', '', 'inbox:i1', '', '', '', 'me', '', 0, 'm3', 'f')`,
		)
		.run();
	db.sqlite.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, shared) VALUES ('i1', 'ada', 'agents.example.com')").run();
	db.sqlite.prepare(`INSERT INTO "grant" (user_id, client_id, mailbox_id, level, rules, expires_at, created_at) VALUES ('ada', ?, 'i1', 'ask', '{}', NULL, 0)`).run(sales);
	const levels = async (env: HoldEnv) => (await grantsPage(db, "ada", sales, "", 1, NOW, env)).rows.map((row) => [row.mailboxId, row.level, row.effective]);
	expect(await levels({ INBOX_DOMAINS: "agents.example.com" })).toEqual([["i1", "ask", "draft"], ["m1", "full", "full"]]);
	expect(await levels({ INBOX_DOMAINS: "agents.example.com", MAIL_OUT: {} as SendEmail })).toEqual([["i1", "ask", "ask"], ["m1", "full", "full"]]);
	expect(await levels({})).toEqual([["i1", "ask", null], ["m1", "full", "full"]]);
});

test("names are found by what was typed, and counted, for one person only", async () => {
	const { db, desk, sales, other } = await world();
	expect(await agentNames(db, "ada", "", null)).toEqual([
		{ id: desk, name: "Desk bot" },
		{ id: sales, name: "sales" },
	]);
	expect(await agentNames(db, "ada", "SAL", null)).toEqual([{ id: sales, name: "sales" }]);
	expect(await agentNames(db, "ada", "", sales)).toEqual([{ id: sales, name: "sales" }]);
	expect(await agentNames(db, "ada", "", other)).toEqual([]);
	const boxes = async (q: string, without: string | null) => (await mailboxNames(db, "ada", q, null, without, NOW)).map((box) => box.id);
	expect(await boxes("", null)).toEqual(["m2", "m1", "m3"]);
	expect(await boxes("HELP", null)).toEqual(["m1"]);
	// A grant past its end time leaves the mailbox free to give again.
	expect(await boxes("", sales)).toEqual(["m2", "m3"]);
	expect(await mailboxNames(db, "ada", "", "m9", null, NOW)).toEqual([]);
	const names = await namesFor(db, "ada", [desk, other, "gone"], ["m1", null, "m9"]);
	expect([...names.agents]).toEqual([[desk, "Desk bot"]]);
	expect([...names.mailboxes]).toEqual([["m1", "help@example.com"]]);
	expect([...names.servers]).toEqual([["m1", "mail.example.com"]]);
	expect(await countsOf(db, "ada", NOW)).toEqual({ mailboxes: 3, broken: 1, agents: 2, keyAgents: 2, granted: 2, cutOff: 1 });
	expect(await countsOf(db, "nobody", NOW)).toEqual({ mailboxes: 0, broken: 0, agents: 0, keyAgents: 0, granted: 0, cutOff: 0 });
});

test("an agent's page counts its calls of the kept days and lists the mailboxes it has access to now", async () => {
	const { db, desk, sales, other } = await world();
	expect(await agentSeen(db, "ada", desk, NOW, "UTC")).toEqual({ clientId: desk, name: "Desk bot", keyed: true, mailboxes: 2, lastCallAt: NOW, today: 2, days: 30, calls: 4, sent: 1, refused: 1 });
	expect(await agentSeen(db, "ada", other, NOW, "UTC")).toBeNull();
	expect(await agentSeen(db, "bob", other, NOW, "UTC")).toMatchObject({ name: "Desk too", mailboxes: 0, lastCallAt: null, today: 0, calls: 0, sent: 0, refused: 0 });
	expect(await grantsPage(db, "ada", desk, "", 1, NOW, SCOPE)).toMatchObject({
		page: 1,
		total: 2,
		rows: [
			{ mailboxId: "m2", address: "Billing@example.com", server: "imap.example.net", problem: "reconnect", level: "read", rules: {}, expiresAt: NOW + DAY },
			{ mailboxId: "m1", address: "help@example.com", server: "mail.example.com", problem: null, level: "ask", rules: { days: 30 }, expiresAt: null },
		],
	});
	expect((await grantsPage(db, "ada", desk, "HELP", 1, NOW, SCOPE)).rows.map((row) => row.mailboxId)).toEqual(["m1"]);
	expect(await grantsPage(db, "ada", desk, "", 9, NOW, SCOPE)).toMatchObject({ page: 1, total: 2 });
	expect((await grantsPage(db, "ada", desk, "", 9, NOW, SCOPE)).rows).toHaveLength(2);
	expect((await grantsPage(db, "ada", sales, "", 1, NOW, SCOPE)).total).toBe(1);
	expect((await grantsPage(db, "bob", desk, "", 1, NOW, SCOPE)).total).toBe(0);
	expect(await grantOf(db, "ada", desk, "m1", NOW)).toMatchObject({ mailboxId: "m1", level: "ask", rules: { days: 30 }, expiresAt: null });
	expect(await grantOf(db, "ada", sales, "m3", NOW)).toBeNull();
});

test("the sends list pages one kind of the person's sends and counts every kind", async () => {
	const { db, desk, sales } = await world();
	const ask = db.sqlite.prepare("INSERT INTO ask (id, user_id, client_id, mailbox_id, email_id, state, created_at, decided_at, expires_at) VALUES (?, 'ada', ?, ?, ?, ?, ?, ?, ?)");
	ask.run("a1", desk, "m1", "e1", "waiting", NOW - 100, null, NOW + DAY);
	ask.run("a2", desk, "m2", "e2", "waiting", NOW - 300, null, NOW + DAY);
	ask.run("a3", sales, "m1", "e3", "sent", NOW - 900, NOW - 800, NOW + DAY);
	ask.run("a4", sales, "m1", "e4", "running", NOW - 500, NOW - 5, NOW + DAY);
	ask.run("a5", desk, "m1", "e5", "declined", NOW - 700, NOW - 600, NOW + DAY);
	ask.run("a6", desk, "m1", "e6", "failed", NOW - 400, NOW - 300, NOW + DAY);
	const waiting: AsksAsk = { only: "waiting", clientId: null, mailboxId: null, page: 1 };
	const found = await asksPage(db, "ada", waiting);
	expect(found.counts).toEqual({ waiting: 2, sent: 2, declined: 1, failed: 1 });
	expect(found.total).toBe(2);
	const ids = async (ask: Partial<AsksAsk>) => (await asksPage(db, "ada", { ...waiting, ...ask })).rows.map((row) => row.id);
	// The one that ends first is first.
	expect(await ids({})).toEqual(["a2", "a1"]);
	expect(await ids({ only: "sent" })).toEqual(["a4", "a3"]);
	expect(await ids({ only: "declined" })).toEqual(["a5"]);
	expect(await ids({ only: "failed" })).toEqual(["a6"]);
	expect(await ids({ mailboxId: "m2" })).toEqual(["a2"]);
	expect(await ids({ clientId: sales })).toEqual([]);
	expect((await asksPage(db, "ada", { ...waiting, clientId: sales })).counts).toEqual({ waiting: 0, sent: 2, declined: 0, failed: 0 });
	// The last send of page 2 was answered: the page before it is what is left.
	expect(await asksPage(db, "ada", { ...waiting, page: 2 })).toMatchObject({ page: 1, rows: [{ id: "a2" }, { id: "a1" }] });
	expect((await asksPage(db, "ada", { ...waiting, clientId: sales, page: 3 })).page).toBe(1);
	expect((await asksPage(db, "bob", waiting)).counts).toEqual({ waiting: 0, sent: 0, declined: 0, failed: 0 });
});
