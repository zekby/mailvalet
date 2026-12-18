import { expect, test } from "bun:test";
import { createKeyAgent } from "../../auth/agent-keys.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import { type AgentsAsk, agentsPage } from "./agents.ts";

const DAY = 86_400;
/** Noon of a UTC day. */
const NOW = 20_000 * DAY + DAY / 2;
const ALL: AgentsAsk = { q: "", only: null, sort: "busiest", page: 1 };

test("the agents list searches, narrows and orders one person's agents, with what each holds and its calls by day", async () => {
	const db = createD1();
	addUser(db, "ada");
	addUser(db, "bob");
	const agent = async (userId: string, name: string) => (await createKeyAgent(db, userId, name, NOW))?.clientId ?? "";
	const alpha = await agent("ada", "Alpha");
	const beta = await agent("ada", "beta bot");
	const gamma = await agent("ada", "Gamma");
	await agent("bob", "Alpha too");
	const mailbox = db.sqlite.prepare("INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at) VALUES (?, 'ada', ?, '', ?, '', '', '', 'ada', '', 0)");
	mailbox.run("m1", "one@example.com", "https://one.example.com");
	mailbox.run("m2", "two@example.com", "https://two.example.com");
	const grant = db.sqlite.prepare(`INSERT INTO "grant" (user_id, client_id, mailbox_id, level, rules, expires_at, created_at) VALUES ('ada', ?, ?, ?, '{}', ?, 0)`);
	grant.run(alpha, "m1", "ask", null);
	grant.run(alpha, "m2", "full", null);
	// Past its end time: it opens nothing.
	grant.run(beta, "m1", "full", NOW - 1);
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, at) VALUES ('ada', ?, 'm1', 'read_mail', 'done', ?)");
	for (const at of [NOW, NOW - 60, NOW - 120, NOW - 6 * DAY, NOW - 8 * DAY]) call.run(alpha, at);
	call.run(beta, NOW - 2 * DAY);

	const all = await agentsPage(db, "ada", ALL, NOW, "UTC");
	expect(all.counts).toEqual({ all: 3, active: 1, approval: 1, automatic: 1, none: 2, quiet: 1 });
	expect(all.total).toBe(3);
	expect((await agentsPage(db, "ada", { ...ALL, only: "none" }, NOW, "UTC")).total).toBe(2);
	expect(all.rows).toEqual([
		{ clientId: alpha, name: "Alpha", keyed: true, lastCallAt: NOW, mailboxes: 2, approval: 1, automatic: 1, top: "full", calls: [1, 0, 0, 0, 0, 0, 3] },
		{ clientId: beta, name: "beta bot", keyed: true, lastCallAt: NOW - 2 * DAY, mailboxes: 0, approval: 0, automatic: 0, top: null, calls: [0, 0, 0, 0, 1, 0, 0] },
		{ clientId: gamma, name: "Gamma", keyed: true, lastCallAt: null, mailboxes: 0, approval: 0, automatic: 0, top: null, calls: [0, 0, 0, 0, 0, 0, 0] },
	]);

	const names = async (ask: Partial<AgentsAsk>) => (await agentsPage(db, "ada", { ...ALL, ...ask }, NOW, "UTC")).rows.map((row) => row.name);
	expect(await names({ q: "BET" })).toEqual(["beta bot"]);
	// A name with letters past ASCII is found by its own letters.
	const emile = await agent("ada", "Émile");
	expect(await names({ q: "Émil" })).toEqual(["Émile"]);
	db.sqlite.prepare("DELETE FROM agent_key WHERE client_id = ?").run(emile);
	expect((await agentsPage(db, "ada", { ...ALL, q: "BET" }, NOW, "UTC")).counts.all).toBe(1);
	expect(await names({ only: "active" })).toEqual(["Alpha"]);
	expect(await names({ only: "approval" })).toEqual(["Alpha"]);
	expect(await names({ only: "automatic" })).toEqual(["Alpha"]);
	expect(await names({ only: "none" })).toEqual(["beta bot", "Gamma"]);
	expect(await names({ only: "quiet" })).toEqual(["Gamma"]);
	expect(await names({ sort: "name" })).toEqual(["Alpha", "beta bot", "Gamma"]);
	expect(await names({ sort: "latest" })).toEqual(["Alpha", "beta bot", "Gamma"]);
	// A page past the end answers the last one.
	expect(await agentsPage(db, "ada", { ...ALL, page: 9 }, NOW, "UTC")).toMatchObject({ page: 1, rows: all.rows });
	expect(all.page).toBe(1);
	grant.run(gamma, "m2", "ask", null);
	expect(await names({ only: "approval" })).toEqual(["Alpha", "Gamma"]);
	expect(await names({ only: "automatic" })).toEqual(["Alpha"]);
	expect((await agentsPage(db, "bob", ALL, NOW, "UTC")).rows.map((row) => row.name)).toEqual(["Alpha too"]);
});

test("an agent is active when it called on the person's own today", async () => {
	const db = createD1();
	addUser(db, "ada");
	const agent = (await createKeyAgent(db, "ada", "Alpha", NOW))?.clientId ?? "";
	// An hour before UTC midnight: yesterday in UTC, today two hours east of it.
	db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, at) VALUES ('ada', ?, 'm1', 'read_mail', 'done', ?)").run(agent, NOW - 13 * 3600);

	const utc = await agentsPage(db, "ada", ALL, NOW, "UTC");
	expect(utc.counts.active).toBe(0);
	expect(utc.rows[0]?.calls).toEqual([0, 0, 0, 0, 0, 1, 0]);
	const east = await agentsPage(db, "ada", ALL, NOW, "Etc/GMT-2");
	expect(east.counts.active).toBe(1);
	expect(east.rows[0]?.calls).toEqual([0, 0, 0, 0, 0, 0, 1]);
});
