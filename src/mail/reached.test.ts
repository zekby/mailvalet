// What is kept of the people outreach reached: taken with the slot, given back when the mail did not get to them, and gone after 90 days.
import { afterAll, expect, mock, test } from "bun:test";
import { runAsk } from "../asks/run.ts";
import { asksOf, decide } from "../asks/store.ts";
import { grantedMailboxes } from "../grants/store.ts";
import { sweep } from "../guards/sweep.ts";
import * as jmap from "../jmap/server.ts";
import { AGENT, NOW, rig, USER } from "../testing/mcp.ts";
import { limit, mail, rows } from "../testing/outreach.ts";
import { rememberDraft } from "./drafts.ts";
import { reachedLately, reachOf } from "./outreach.ts";
import { MailServerError } from "./server.ts";
import { settleSlot, takeSlot } from "./slots.ts";

const DAY = 86_400;
const real = jmap.jmapServer;
/** The fake mail server takes every recipient: a refusal is planted where the mail server would report it. */
let refusing: string[] = [];
mock.module("../jmap/server.ts", () => ({
	...jmap,
	jmapServer: (conn: Parameters<typeof real>[0]) => {
		const server = real(conn);
		return { ...server, send: async (out: Parameters<typeof server.send>[0]) => ({ refused: [...(await server.send(out)).refused, ...refusing] }) };
	},
}));
// A module mock outlives the file: the real server is put back for the files that follow.
afterAll(() => mock.module("../jmap/server.ts", () => ({ ...jmap, jmapServer: real })));

test("a slot is taken only under the limits the draft was checked against, and a mail turned down reaches no one", async () => {
	const r = await rig("full");
	await limit(r, { addressDays: 7 });
	const boxNow = async () => {
		const [box] = await grantedMailboxes(r.env, USER, AGENT, NOW);
		if (!box) throw new Error("no mailbox");
		return box;
	};
	const box = await boxNow();
	const claim = async (emailId: string) => {
		const draft = { userId: USER, clientId: AGENT, mailboxId: r.mailbox, emailId, createdAt: NOW, replyTo: null };
		await rememberDraft(r.db, draft, box.authRevision);
		return takeSlot(r.db, draft, box, await reachOf(r.env, box, ["ada@there.example"]), NOW);
	};
	const slot = await claim("d1");
	expect(slot).not.toBeNull();
	expect(await claim("d2")).toBeNull();
	await settleSlot(r.db, slot ?? "", new MailServerError("method", "The server said no."));
	expect(rows(r)).toBe(0);
	const unsure = await claim("d3");
	await settleSlot(r.db, unsure ?? "", new MailServerError("unreachable", "The mail server did not answer."));
	expect(rows(r)).toBe(1);
	r.db.sqlite.prepare("DELETE FROM outreach").run();
	await limit(r, { addressDays: 8 });
	expect(await claim("d4")).toBeNull();
});

test("a recipient the mail server refused is not counted as reached, sent at once or after a yes", async () => {
	const r = await rig("full");
	await limit(r, { domainDays: 7 });
	try {
		refusing = ["BOB@one.example", "cem@two.example"];
		const sent = await mail(r, { to: ["ada@one.example", "bob@one.example", "cem@two.example"] });
		expect(sent).toMatchObject({ state: "sent", to: ["ada@one.example"], refused: ["bob@one.example", "cem@two.example"] });
		expect(rows(r)).toBe(1);
		refusing = ["cem@two.example"];
		expect((await mail(r, { to: ["cem@two.example", "dan@three.example"] }, r, { ask_first: true })).state).toBe("waiting_for_person");
		const ask = (await asksOf(r.db, USER)).find((one) => one.state === "waiting");
		const running = await decide(r.db, USER, ask?.id ?? "", true, NOW);
		if (!running) throw new Error("no ask");
		expect((await runAsk(r.env, running, NOW)).state).toBe("sent");
		expect(rows(r)).toBe(2);
	} finally {
		refusing = [];
	}
	expect((await mail(r, { to: ["eve@one.example"] })).error).toContain("Reached before: one.example");
	expect((await mail(r, { to: ["eve@three.example"] })).error).toContain("Reached before: three.example");
	expect((await mail(r, { to: ["cem@two.example"] })).state).toBe("sent");
});

test("a mail that left counts and is not offered again when its move to Sent ends in an error", async () => {
	const r = await rig("full");
	await limit(r, { addressDays: 7 });
	r.jmap.refuseMove = "error";
	expect((await mail(r, { to: ["ada@there.example"] })).state).toBe("sent");
	expect(r.jmap.sent).toHaveLength(1);
	expect(rows(r)).toBe(1);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM draft").get()?.n).toBe(0);
	expect(Object.keys(r.jmap.mail(r.jmap.sent[0]?.emailId ?? "")?.mailboxIds ?? {})).toEqual(["sent"]);
});

test("the panel reads how many people a mailbox reached in a day and in an hour, its own person only", async () => {
	const r = await rig("full");
	await limit(r, { perDay: 9 });
	expect(await reachedLately(r.db, USER, NOW)).toEqual(new Map());
	expect((await mail(r, { to: ["ada@one.example", "bob@two.example"] })).state).toBe("sent");
	r.db.sqlite.prepare("UPDATE outreach SET at = at - 7200").run();
	expect((await mail(r, { to: ["cem@two.example"] })).state).toBe("sent");
	expect(await reachedLately(r.db, USER, NOW)).toEqual(new Map([[r.mailbox, { day: 3, hour: 1 }]]));
	expect(await reachedLately(r.db, "someone-else", NOW)).toEqual(new Map());
	expect(await reachedLately(r.db, USER, NOW + DAY)).toEqual(new Map());
});

test("the record holds no address or domain, only while a limit counts, and goes after 90 days", async () => {
	const r = await rig("full");
	expect((await mail(r, { to: ["ada@there.example"] })).state).toBe("sent");
	await limit(r, { perMail: 5, links: 5 });
	expect((await mail(r, { to: ["ada@there.example"] })).state).toBe("sent");
	expect(rows(r)).toBe(0);
	await limit(r, { perDay: 5, domainDays: 1 });
	expect((await mail(r, { to: ["ada@there.example"] })).state).toBe("sent");
	expect((await mail(r, { to: ["bob@there.example"] })).error).toContain("there.example");
	expect(rows(r)).toBe(1);
	for (const table of ["outreach", "send_slot", "activity"]) expect(JSON.stringify(r.db.sqlite.prepare(`SELECT * FROM ${table}`).all())).not.toContain("there.example");
	await sweep(r.db, NOW + 90 * DAY);
	expect(rows(r)).toBe(1);
	await sweep(r.db, NOW + 90 * DAY + 1);
	expect(rows(r)).toBe(0);
});
