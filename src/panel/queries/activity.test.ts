import { expect, test } from "bun:test";
import { dayString } from "../../core/env.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import { activityOf } from "../../mcp/activity.ts";
import { activityCounts } from "./activity.ts";

const DAY = 86_400;
const HOUR = 3600;
/** Noon of a UTC day. */
const NOW = 20_000 * DAY + DAY / 2;

test("the activity counts follow the choice, by the person's own days", async () => {
	const db = createD1();
	addUser(db, "ada");
	addUser(db, "bob");
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, at) VALUES (?, ?, ?, ?, ?, ?)");
	call.run("ada", "c1", "m1", "read_mail", "done", NOW);
	// An hour before UTC midnight: yesterday in UTC, today two hours east of it.
	call.run("ada", "c1", "m1", "read_mail", "done", NOW - 13 * HOUR);
	call.run("ada", "c1", "m2", "send_mail", "asked", NOW - DAY);
	call.run("ada", "c2", "m1", "read_mail", "refused", NOW - 2 * DAY);
	call.run("ada", "c2", "m1", "search_mail", "failed", NOW - 29 * DAY);
	// Kept, but before the days that are drawn.
	call.run("ada", "c1", "m1", "read_mail", "done", NOW - 31 * DAY);
	call.run("bob", "c9", "m9", "read_mail", "done", NOW);

	const all = await activityCounts(db, "ada", {}, "UTC", NOW);
	expect(all.ended).toEqual({ done: 3, refused: 1, failed: 1, asked: 1 });
	expect(all.byDay).toHaveLength(30);
	expect(all.byDay[0]).toEqual({ day: dayString(NOW - 29 * DAY), calls: 1 });
	expect(all.byDay.slice(-3)).toEqual([
		{ day: dayString(NOW - 2 * DAY), calls: 1 },
		{ day: dayString(NOW - DAY), calls: 2 },
		{ day: dayString(NOW), calls: 1 },
	]);
	const east = await activityCounts(db, "ada", {}, "Etc/GMT-2", NOW);
	expect(east.byDay.slice(-2).map((day) => day.calls)).toEqual([1, 2]);
	expect(east.byDay.at(-1)?.day).toBe(dayString(NOW));

	const drawn = async (only: Parameters<typeof activityCounts>[2]) => (await activityCounts(db, "ada", only, "UTC", NOW)).byDay.reduce((sum, day) => sum + day.calls, 0);
	expect(await drawn({})).toBe(5);
	// The outcome narrows the days, not the counts by outcome.
	expect(await drawn({ outcome: "done" })).toBe(2);
	expect((await activityCounts(db, "ada", { outcome: "done" }, "UTC", NOW)).ended).toEqual(all.ended);
	expect(await drawn({ clientId: "c2" })).toBe(2);
	expect((await activityCounts(db, "ada", { clientId: "c1" }, "UTC", NOW)).ended).toEqual({ done: 3, refused: 0, failed: 0, asked: 1 });
	expect(await drawn({ mailboxId: "m2" })).toBe(1);
	expect((await activityCounts(db, "ada", { tool: "send_mail" }, "UTC", NOW)).ended).toEqual({ done: 0, refused: 0, failed: 0, asked: 1 });
	expect(await drawn({ clientId: "c1", mailboxId: "m1", tool: "read_mail", outcome: "done" })).toBe(2);
});

test("the list and its counts narrow to the calls that met one shield kind", async () => {
	const db = createD1();
	addUser(db, "ada");
	addUser(db, "bob");
	const call = db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, detail, at) VALUES (?, 'c1', 'm1', ?, ?, ?, ?)");
	call.run("ada", "search_mail", "done", JSON.stringify({ count: 2, shield: { codes: 1 } }), NOW);
	call.run("ada", "read_mail", "refused", JSON.stringify({ shield: { codes: 1, mail: 1 } }), NOW - DAY);
	call.run("ada", "read_mail", "done", JSON.stringify({ mails: ["x"], shield: { hidden: 1 } }), NOW);
	call.run("ada", "read_mail", "done", null, NOW);
	call.run("bob", "search_mail", "done", JSON.stringify({ shield: { codes: 1 } }), NOW);
	expect((await activityOf(db, "ada", null, { shield: "codes" })).map((row) => row.tool)).toEqual(["read_mail", "search_mail"]);
	expect((await activityOf(db, "ada", null, { shield: "mail", outcome: "refused" })).length).toBe(1);
	expect((await activityOf(db, "ada", null, {})).length).toBe(4);
	const codes = await activityCounts(db, "ada", { shield: "codes" }, "UTC", NOW);
	expect(codes.ended).toEqual({ done: 1, refused: 1, failed: 0, asked: 0 });
	expect(codes.byDay.slice(-2).map((day) => day.calls)).toEqual([1, 1]);
	expect((await activityCounts(db, "ada", { shield: "codes", outcome: "done" }, "UTC", NOW)).byDay.reduce((sum, day) => sum + day.calls, 0)).toBe(1);
});
