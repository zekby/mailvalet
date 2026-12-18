import { expect, test } from "bun:test";
import { dayString } from "../../core/env.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import { countedOf } from "./overview.ts";

const DAY = 86_400;
/** Noon of a UTC day. */
const NOW = 20_000 * DAY + DAY / 2;

test("the overview counts one person's calls by day, agent, mailbox, tool and outcome", async () => {
	const db = createD1();
	addUser(db, "ada");
	addUser(db, "bob");
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, detail, at, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
	call.run("ada", "c1", "m1", "read_mail", "done", null, NOW, 100);
	call.run("ada", "c1", "m1", "send_mail", "done", '{"sent":true}', NOW - 60, 300);
	call.run("ada", "c2", "m1", "send_mail", "asked", '{"draft":"d1"}', NOW - 120, null);
	call.run("ada", "c2", "m2", "search_mail", "refused", null, NOW - 180, null);
	call.run("ada", "c1", null, "list_mailboxes", "failed", null, NOW - 240, 200);
	call.run("ada", "c1", "m1", "read_mail", "done", null, NOW - 6 * DAY, null);
	call.run("ada", "c1", "m1", "read_mail", "done", null, NOW - 7 * DAY, null);
	call.run("bob", "c9", "m9", "read_mail", "done", null, NOW, 900);
	db.sqlite
		.prepare("INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at) VALUES ('m1', 'ada', 'ada@example.com', '', 'https://mail.example.com', '', '', '', 'ada', '', 0)")
		.run();
	const ask = db.sqlite.prepare("INSERT INTO ask (id, user_id, client_id, mailbox_id, email_id, state, created_at, expires_at) VALUES (?, 'ada', 'c2', 'm1', ?, 'waiting', ?, ?)");
	ask.run("a1", "e1", NOW - 500, NOW + 1000);
	// Past its time: it no longer waits.
	ask.run("a2", "e2", NOW - 9000, NOW - 1);

	const week = await countedOf(db, "ada", 7, NOW, "UTC");
	expect(week.byDay).toHaveLength(7);
	expect(week.byDay[0]).toEqual({ day: dayString(NOW - 6 * DAY), calls: 1, sent: 0, refused: 0, agents: 1 });
	expect(week.byDay[3]).toEqual({ day: dayString(NOW - 3 * DAY), calls: 0, sent: 0, refused: 0, agents: 0 });
	expect(week.byDay[6]).toEqual({ day: dayString(NOW), calls: 5, sent: 1, refused: 1, agents: 2 });
	expect(week.ended).toEqual({ done: 3, refused: 1, failed: 1, asked: 1 });
	expect(week.ms).toBe(200);
	expect(week.agents).toEqual([{ id: "c1", calls: 4 }, { id: "c2", calls: 2 }]);
	expect(week.mailboxes).toEqual([{ id: "m1", calls: 4 }, { id: "m2", calls: 1 }]);
	expect(week.tools).toEqual([{ id: "read_mail", calls: 2 }, { id: "send_mail", calls: 2 }, { id: "list_mailboxes", calls: 1 }, { id: "search_mail", calls: 1 }]);
	expect(week.waitingSince).toBe(NOW - 500);

	const month = await countedOf(db, "ada", 30, NOW, "UTC");
	expect(month.byDay).toHaveLength(30);
	expect(month.byDay.reduce((sum, day) => sum + day.calls, 0)).toBe(7);

	const nobody = await countedOf(db, "nobody", 7, NOW, "UTC");
	expect(nobody).toMatchObject({ ended: { done: 0, refused: 0, failed: 0, asked: 0 }, ms: null, agents: [], mailboxes: [], tools: [], waitingSince: null });
});

test("the overview sums what was kept from the agents by kind, for one person and its days only", async () => {
	const db = createD1();
	addUser(db, "ada");
	addUser(db, "bob");
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, detail, at) VALUES (?, 'c1', 'm1', 'search_mail', 'done', ?, ?)");
	call.run("ada", JSON.stringify({ count: 3, shield: { codes: 2, hidden: 1 } }), NOW);
	call.run("ada", JSON.stringify({ shield: { codes: 1, send_to: 1 } }), NOW - DAY);
	// A kind this copy does not know, and a value that is no count, are left out.
	call.run("ada", JSON.stringify({ shield: { someday: 4, bidi: "x" } }), NOW);
	call.run("ada", JSON.stringify({ count: 1 }), NOW);
	call.run("ada", null, NOW);
	call.run("ada", JSON.stringify({ shield: { codes: 9 } }), NOW - 8 * DAY);
	// An hour before the first UTC midnight of the week: outside it in UTC, inside it two hours east of it.
	call.run("ada", JSON.stringify({ shield: { hidden: 2 } }), NOW - 6 * DAY - 13 * 3600);
	call.run("bob", JSON.stringify({ shield: { codes: 5 } }), NOW);
	expect((await countedOf(db, "ada", 7, NOW, "UTC")).shield).toEqual({ codes: 3, hidden: 1, send_to: 1 });
	expect((await countedOf(db, "ada", 7, NOW, "Etc/GMT-2")).shield).toEqual({ codes: 3, hidden: 3, send_to: 1 });
	expect((await countedOf(db, "ada", 30, NOW, "UTC")).shield).toEqual({ codes: 12, hidden: 3, send_to: 1 });
	expect((await countedOf(db, "nobody", 7, NOW, "UTC")).shield).toEqual({});
});

test("the overview counts by the person's own days", async () => {
	const db = createD1();
	addUser(db, "ada");
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, at) VALUES ('ada', 'c1', 'm1', 'read_mail', 'done', ?)");
	// An hour before UTC midnight: yesterday in UTC, today two hours east of it.
	call.run(NOW - 13 * 3600);
	call.run(NOW);

	const utc = await countedOf(db, "ada", 7, NOW, "UTC");
	expect(utc.byDay.slice(-2).map((day) => day.calls)).toEqual([1, 1]);
	const east = await countedOf(db, "ada", 7, NOW, "Etc/GMT-2");
	expect(east.byDay.slice(-2).map((day) => day.calls)).toEqual([0, 2]);
	expect(east.byDay.at(-1)?.day).toBe(dayString(NOW));
});
