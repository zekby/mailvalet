// A mailbox's limits on outreach against the fake mail server: both ways a mail leaves, two agents on one mailbox, and what is kept.
import { expect, test } from "bun:test";
import { runAsk } from "../asks/run.ts";
import { asksOf, decide } from "../asks/store.ts";
import type { Outreach } from "../grants/outreach.ts";
import { grantedMailboxes } from "../grants/store.ts";
import { sweep } from "../guards/sweep.ts";
import { AGENT, type Client, NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { MailServerError } from "./server.ts";
import { rememberDraft } from "./drafts.ts";
import { reachOf, setOutreach } from "./outreach.ts";
import { keepSlot, settleSlot, takeSlot } from "./slots.ts";

const DAY = 86_400;
const person = (email: string) => ({ name: null, email });
const limit = async (r: Rig, limits: Outreach) => expect(await setOutreach(r.db, USER, r.mailbox, limits)).toBe(true);
/** Writes a draft and sends it: the answer of send_mail. */
async function mail(r: Rig, args: Record<string, unknown>, by: Client = r) {
	const draft = await by.call("draft_mail", { mailbox: r.mailbox, subject: "Hello", body: "Hi", ...args });
	if (draft.error) throw new Error(String(draft.error));
	return by.call("send_mail", { mailbox: r.mailbox, draft: draft.draft });
}
const rows = (r: Rig) => Number(r.db.sqlite.prepare("SELECT count(*) AS n FROM outreach").get()?.n);

test("agents that share a mailbox share its day, and answers go on past it", async () => {
	const r = await rig("full");
	await limit(r, { perDay: 2 });
	const other = await r.agent("other", "full");
	expect((await mail(r, { to: ["a@one.example"] })).state).toBe("sent");
	expect((await mail(r, { to: ["b@two.example"] }, other)).state).toBe("sent");
	expect((await mail(r, { to: ["c@three.example"] })).error).toContain("agents together may reach 2 people by outreach in 24 hours");
	expect((await mail(r, { to: ["c@three.example"] }, other)).error).toContain("There is room for this draft from 2026-11-12T00:00:00.000Z");
	r.jmap.add({ id: "q", from: [person("ada@there.example")], cc: [person("bob@there.example")] });
	expect((await mail(r, { reply_to: "q", reply_all: true })).state).toBe("sent");
	expect((await mail(r, { reply_to: "q", to: ["ada@there.example", "eve@else.example"] })).error).toContain("outreach");
	expect(rows(r)).toBe(2);
});

test("a mail to more people counts each, and an agent's own share holds only that agent", async () => {
	const r = await rig("full", { send: { outreachPerDay: 2 } });
	const other = await r.agent("other", "full");
	expect((await mail(r, { to: ["a@one.example"], bcc: ["b@two.example"] })).state).toBe("sent");
	expect((await mail(r, { to: ["c@three.example"] })).error).toContain("This agent may reach 2 people");
	expect((await mail(r, { to: ["c@three.example"] }, other)).state).toBe("sent");
});

test("the same person waits for the days set, also as an answer to the mailbox's own mail, until they write back", async () => {
	const r = await rig("full");
	await limit(r, { addressDays: 7 });
	const first = await r.call("draft_mail", { mailbox: r.mailbox, to: ["ada@there.example"], subject: "Hello", body: "Hi" });
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft: first.draft })).state).toBe("sent");
	expect((await mail(r, { to: ["ADA@there.example", "new@else.example"] })).error).toContain("Reached before: ada@there.example (free from 2026-11-18T00:00:00.000Z)");
	expect((await mail(r, { reply_to: first.draft })).error).toContain("the same address once in 7 days");
	expect((await mail(r, { to: ["bob@there.example"] })).state).toBe("sent");
	r.jmap.add({ id: "back", from: [person("ada@there.example")] });
	expect((await mail(r, { reply_to: "back" })).state).toBe("sent");
	r.db.sqlite.prepare("UPDATE outreach SET at = at - ?").run(7 * DAY);
	expect((await mail(r, { to: ["ada@there.example"] })).state).toBe("sent");
});

test("the same domain waits for the days set, and a public mail provider's does not", async () => {
	const r = await rig("full");
	await limit(r, { domainDays: 1, known: ["*@team.example"] });
	// One mail may reach two people of one domain.
	expect((await mail(r, { to: ["a@there.example", "b@there.example"] })).state).toBe("sent");
	expect((await mail(r, { to: ["c@there.example"] })).error).toContain("Reached before: there.example");
	for (const to of ["a@gmail.com", "b@gmail.com", "a@team.example", "b@team.example"]) expect([to, (await mail(r, { to: [to] })).state]).toEqual([to, "sent"]);
});

test("an hour, one mail's people and its links are limited for outreach only", async () => {
	const r = await rig("full");
	await limit(r, { perHour: 1, perMail: 1, links: 1 });
	expect((await mail(r, { to: ["a@one.example"], cc: ["b@two.example"] })).error).toContain("may reach 1 person, and this draft reaches 2");
	expect((await mail(r, { to: ["a@one.example"], body: "[One](https://a.example) https://b.example" })).error).toContain("may hold 1 link, and this draft holds 2");
	expect((await mail(r, { to: ["a@one.example"], body: "[One](https://a.example) https://a.example" })).state).toBe("sent");
	expect((await mail(r, { to: ["b@two.example"] })).error).toContain("in one hour");
	r.jmap.add({ id: "q", from: [person("ada@there.example")] });
	expect((await mail(r, { reply_to: "q", body: "https://a.example https://b.example" })).state).toBe("sent");
	const shields = r.db.sqlite.prepare("SELECT json_extract(detail, '$.shield') AS shield FROM activity WHERE outcome = 'refused' ORDER BY id").all();
	expect(shields).toEqual([{ shield: '{"outreach_people":1}' }, { shield: '{"outreach_links":1}' }, { shield: '{"outreach_cap":1}' }]);
});

test("a yes is held to the limits as they are then, and two at once share the last place", async () => {
	const r = await rig("ask");
	await limit(r, { perDay: 1, addressDays: 30 });
	const wait = async (to: string) => {
		expect((await mail(r, { to: [to] })).state).toBe("waiting_for_person");
		const ask = (await asksOf(r.db, USER)).find((one) => one.state === "waiting");
		const running = await decide(r.db, USER, ask?.id ?? "", true, NOW);
		if (!running) throw new Error("no ask");
		return running;
	};
	const asks = [await wait("a@one.example"), await wait("b@two.example")];
	const ends = await Promise.all(asks.map((ask) => runAsk(r.env, ask, NOW)));
	expect(ends.map((end) => end.state).sort()).toEqual(["failed", "sent"]);
	expect(ends.find((end) => end.state === "failed")?.reason).toContain("by outreach in 24 hours");
	expect(r.jmap.sent).toHaveLength(1);
	expect(rows(r)).toBe(1);
	// Asking is held to them too: nobody is asked for a send that could not go.
	expect((await mail(r, { to: ["c@three.example"] })).error).toContain("by outreach in 24 hours");
});

test("two direct sends at once share the last place", async () => {
	const r = await rig("full");
	await limit(r, { perHour: 1 });
	const other = await r.agent("other", "full");
	const answers = await Promise.all([mail(r, { to: ["a@one.example"] }), mail(r, { to: ["b@two.example"] }, other)]);
	expect(answers.filter((answer) => answer.state === "sent")).toHaveLength(1);
	expect(r.jmap.sent).toHaveLength(1);
	expect(rows(r)).toBe(1);
});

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

test("a mail some recipients did not get counts only the others", async () => {
	const r = await rig("full");
	await limit(r, { domainDays: 7 });
	const [box] = await grantedMailboxes(r.env, USER, AGENT, NOW);
	if (!box) throw new Error("no mailbox");
	const draft = { userId: USER, clientId: AGENT, mailboxId: r.mailbox, emailId: "d1", createdAt: NOW, replyTo: null };
	await rememberDraft(r.db, draft, box.authRevision);
	const reach = await reachOf(r.env, box, ["ada@one.example", "bob@one.example", "cem@two.example"]);
	const slot = await takeSlot(r.db, draft, box, reach, NOW);
	expect(rows(r)).toBe(3);
	await keepSlot(r.db, slot ?? "", reach, ["bob@one.example", "cem@two.example"]);
	expect(rows(r)).toBe(1);
	expect((await mail(r, { to: ["dan@one.example"] })).error).toContain("Reached before: one.example");
	expect((await mail(r, { to: ["cem@two.example"] })).state).toBe("sent");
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

test("limits that do not fit open nothing", async () => {
	const r = await rig("full");
	r.db.sqlite.prepare("UPDATE mailbox SET outreach = '{\"perWeek\":1}'").run();
	expect(await grantedMailboxes(r.env, USER, AGENT, NOW)).toEqual([]);
});

test("an agent reads the limits and its own share before it writes", async () => {
	const r = await rig("full", { send: { outreachPerDay: 5 } });
	const sends = async () => ((await r.call("list_mailboxes")).mailboxes as { sends: { outreach?: string } }[])[0]?.sends.outreach;
	await limit(r, { perDay: 20, addressDays: 7, links: 1, known: ["*@team.example"] });
	expect(await sends()).toBe(
		"Outreach is mail to people who are not in a received mail it answers. At most: 5 people in 24 hours for this agent; 20 people in 24 hours for all agents of this mailbox together; the same address once in 7 days; 1 link. Never outreach: *@team.example.",
	);
	await limit(r, {});
	await r.grant("full");
	expect(await sends()).toBeUndefined();
});
