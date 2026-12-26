// The person changes a waiting send's draft: written again with its people, thread and files, the send moved in one step, the old
// draft removed. An edit from an older view or during another is refused, a yes waits for an edit, and a send that moved on keeps
// its own draft.
import { afterEach, expect, test } from "bun:test";
import { NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { editDraft, HOLD_SECONDS } from "./edit.ts";
import { runAsk } from "./run.ts";
import { type Ask, askOfDraft, asksOf, decide, dropWaiting } from "./store.ts";

let restore: (() => void) | null = null;
afterEach(() => {
	restore?.();
	restore = null;
});

async function waiting(r: Rig, args: Record<string, unknown>): Promise<{ draft: string; ask: Ask }> {
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, ...args })).draft);
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft })).state).toBe("waiting_for_person");
	const ask = (await asksOf(r.db, USER)).find((one) => one.emailId === draft);
	if (!ask) throw new Error("no ask");
	return { draft, ask };
}

const only = async (r: Rig): Promise<Ask> => (await asksOf(r.db, USER))[0] as Ask;
const locks = (r: Rig) => r.db.sqlite.prepare("SELECT edit_lock AS lock, edit_until AS until FROM ask").get();

test("an edit writes the draft again with its people and thread, moves the send in one step, and the yes sends the new one", async () => {
	const r = await rig("ask");
	r.jmap.add({ id: "orig", messageId: ["orig@sender.example"], references: ["root@sender.example"] });
	const { draft, ask } = await waiting(r, { reply_to: "orig", cc: ["cc@there.example"], bcc: ["bcc@there.example"], body: "First words" });
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "New subject", text: "New words\nSecond line" }, NOW)).toEqual({ revision: 1 });
	const moved = await only(r);
	expect(moved).toMatchObject({ id: ask.id, state: "waiting", revision: 1, expiresAt: ask.expiresAt, createdAt: ask.createdAt });
	expect(moved.emailId).not.toBe(draft);
	expect(r.jmap.mail(moved.emailId)).toMatchObject({
		subject: "New subject",
		text: "New words\nSecond line",
		from: [{ email: "me@example.com" }],
		to: [{ email: "friend@sender.example" }],
		cc: [{ email: "cc@there.example" }],
		bcc: [{ email: "bcc@there.example" }],
		inReplyTo: ["orig@sender.example"],
		references: ["root@sender.example", "orig@sender.example"],
		mailboxIds: { drafts: true },
	});
	expect(r.jmap.mail(draft)).toBeUndefined();
	expect(r.db.sqlite.prepare("SELECT email_id AS id FROM draft").all()).toEqual([{ id: moved.emailId }]);
	expect(locks(r)).toEqual({ lock: null, until: null });
	// The agent still hears of its send under the draft id it asked with.
	expect(await r.call("send_mail", { mailbox: r.mailbox, draft })).toMatchObject({ draft: moved.emailId, state: "waiting_for_person" });
	const yes = await decide(r.db, USER, ask.id, true, NOW);
	expect(yes?.emailId).toBe(moved.emailId);
	expect(await runAsk(r.env, yes as Ask, NOW)).toEqual({ state: "sent", reason: null });
	expect(r.jmap.sent.map((one) => one.emailId)).toEqual([moved.emailId]);
});

test("after edits A -> B -> C, every draft id the agent was answered with still finds the send, and dropping it by one drops all", async () => {
	const r = await rig("ask");
	const { draft: a, ask } = await waiting(r, { to: ["ada@there.example"], subject: "Hi", body: "One" });
	await editDraft(r.env, USER, ask.id, { revision: 0, subject: "Two", text: "Two" }, NOW);
	const b = (await only(r)).emailId;
	await editDraft(r.env, USER, ask.id, { revision: 1, subject: "Three", text: "Three" }, NOW);
	const c = (await only(r)).emailId;
	expect(new Set([a, b, c]).size).toBe(3);
	for (const id of [a, b, c]) {
		expect((await askOfDraft(r.db, ask.mailboxId, id, ask.clientId))?.id).toBe(ask.id);
		expect(await r.call("send_mail", { mailbox: r.mailbox, draft: id })).toMatchObject({ draft: c, state: "waiting_for_person" });
	}
	expect(r.db.sqlite.prepare("SELECT email_id AS id FROM ask_alias ORDER BY rowid").all()).toEqual([{ id: a }, { id: b }]);
	await dropWaiting(r.db, ask.mailboxId, b);
	expect(await asksOf(r.db, USER)).toEqual([]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM ask_alias").get()).toEqual({ n: 0 });
});

test("editing a waiting draft drops an unsafe stored From name without changing its address", async () => {
	const r = await rig("ask");
	const { draft, ask } = await waiting(r, { to: ["reader@example.com"], subject: "Example", body: "Hello." });
	const mail = r.jmap.mail(draft);
	if (!mail) throw new Error("no draft");
	mail.from = [{ email: "me@example.com", name: "Team\u0000note" }];
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "Example", text: "Updated." }, NOW)).toEqual({ revision: 1 });
	expect(r.jmap.mail((await only(r)).emailId)?.from).toEqual([{ email: "me@example.com", name: null }]);
});

test("approval rechecks a From name changed after the send was requested", async () => {
	const r = await rig("ask");
	const { draft, ask } = await waiting(r, { to: ["reader@example.com"], subject: "Example", body: "Hello." });
	const mail = r.jmap.mail(draft);
	if (!mail) throw new Error("no draft");
	mail.from = [{ email: "me@example.com", name: "Example\u202enote" }];
	const yes = await decide(r.db, USER, ask.id, true, NOW);
	const result = await runAsk(r.env, yes as Ask, NOW);
	expect(result.state).toBe("failed");
	expect(result.reason).toContain("draft_mail");
	expect(result.reason).not.toContain("Example");
	expect(r.jmap.sent).toEqual([]);
});

test("a draft's files go with it into the new draft", async () => {
	const r = await rig("ask");
	r.jmap.add({ id: "filed", attachments: [{ blobId: "b1", type: "application/pdf", name: "plan.pdf", size: 10 }] });
	const { ask } = await waiting(r, { forward: "filed", to: ["ada@there.example"], body: "See the plan" });
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "The plan", text: "Here it is" }, NOW)).toEqual({ revision: 1 });
	expect(r.jmap.mail((await only(r)).emailId)?.attachments.map((file) => [file.blobId, file.name])).toEqual([["b1", "plan.pdf"]]);
});

test("an edit from an older view, or while another holds the send, is refused, and a yes waits for an edit while a no does not", async () => {
	const r = await rig("ask");
	const { ask } = await waiting(r, { to: ["ada@there.example"], subject: "Hi", body: "One" });
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "Two", text: "Two" }, NOW)).toEqual({ revision: 1 });
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "Three", text: "Three" }, NOW)).toMatchObject({ error: "stale" });
	expect(await editDraft(r.env, "someone-else", ask.id, { revision: 1, subject: "Three", text: "Three" }, NOW)).toMatchObject({ error: "not_found" });
	r.db.sqlite.prepare("UPDATE ask SET edit_lock = 'another', edit_until = ?").run(NOW + HOLD_SECONDS);
	expect(await editDraft(r.env, USER, ask.id, { revision: 1, subject: "Four", text: "Four" }, NOW)).toMatchObject({ error: "busy" });
	expect(locks(r)).toEqual({ lock: "another", until: NOW + HOLD_SECONDS });
	expect(await decide(r.db, USER, ask.id, true, NOW)).toBeNull();
	expect(await decide(r.db, USER, ask.id, true, NOW + HOLD_SECONDS)).toMatchObject({ state: "running" });
	expect(await editDraft(r.env, USER, ask.id, { revision: 1, subject: "Five", text: "Five" }, NOW + HOLD_SECONDS)).toMatchObject({ error: "not_waiting" });
	const other = await waiting(r, { to: ["ada@there.example"], subject: "Other", body: "Other" });
	r.db.sqlite.prepare("UPDATE ask SET edit_lock = 'another', edit_until = ? WHERE id = ?").run(NOW + HOLD_SECONDS, other.ask.id);
	expect(await decide(r.db, USER, other.ask.id, false, NOW)).toMatchObject({ state: "declined" });
});

test("a send answered while its draft was written keeps its own draft, and the new one is removed", async () => {
	const r = await rig("ask");
	const { draft, ask } = await waiting(r, { to: ["ada@there.example"], subject: "Hi", body: "One" });
	const before = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		if (String(init?.body ?? "").includes('"create"')) r.db.sqlite.prepare("UPDATE ask SET state = 'declined', decided_at = ?").run(NOW);
		return before(input, init);
	}) as typeof fetch;
	restore = () => {
		globalThis.fetch = before;
	};
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "Two", text: "Two" }, NOW)).toMatchObject({ error: "not_waiting" });
	expect(r.jmap.mails.filter((mail) => mail.mailboxIds.drafts).map((mail) => mail.id)).toEqual([draft]);
	expect(await only(r)).toMatchObject({ emailId: draft, revision: 0, state: "declined" });
	expect(locks(r)).toEqual({ lock: null, until: null });
});

test("a mail server that refuses the login marks the mailbox and lets the send go", async () => {
	const r = await rig("ask");
	const { ask } = await waiting(r, { to: ["ada@there.example"], subject: "Hi", body: "One" });
	r.jmap.password = "changed";
	expect(await editDraft(r.env, USER, ask.id, { revision: 0, subject: "Two", text: "Two" }, NOW)).toMatchObject({ error: "refused" });
	expect(r.db.sqlite.prepare("SELECT error FROM mailbox").get()).toEqual({ error: "reconnect" });
	expect(locks(r)).toEqual({ lock: null, until: null });
});
