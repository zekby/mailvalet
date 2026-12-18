// A draft changed in the panel after Show draft in the chat: a yes there names the revision shown, so it sends nothing, and the old
// draft is put away at once, or by the minute cron when Telegram fails.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { editDraft } from "../asks/edit.ts";
import { type Ask, asksOf } from "../asks/store.ts";
import { NOW, type Rig, USER } from "../testing/mcp.ts";
import { telegramRig } from "../testing/telegram.ts";
import { SAY } from "./copy.ts";
import { followAsks, hideChanged } from "./follow.ts";
import { setSwitches } from "./link.ts";

afterEach(() => setSystemTime());

const BODY = "The quiet body of the draft";
const CHANGED = "Words the person wrote instead";

async function waitingSend(r: Rig): Promise<Ask> {
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: ["ada@there.example"], subject: "Numbers", body: BODY })).draft);
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft })).state).toBe("waiting_for_person");
	const ask = (await asksOf(r.db, USER)).find((one) => one.emailId === draft);
	if (!ask) throw new Error("no ask");
	return ask;
}

const shownOf = (r: Rig, id: string) => r.db.sqlite.prepare("SELECT shown_at AS at, shown_revision AS revision FROM telegram_message WHERE ask_id = ?").get(id);
const askNow = async (r: Rig, id: string) => (await asksOf(r.db, USER)).find((ask) => ask.id === id);
const change = (r: Rig, ask: Ask) => editDraft(r.env, USER, ask.id, { revision: 0, subject: "Changed", text: CHANGED }, NOW);

test("a yes for a draft changed in the panel since Show draft sends nothing, puts the old draft away, and the new one sends once shown", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();
	await chat.press(message, `show:${ask.id}`);
	expect(shownOf(r, ask.id)).toEqual({ at: NOW, revision: 0 });
	// Saved in the panel; the chat still shows the old draft until the panel's answer puts it away.
	expect(await change(r, ask)).toEqual({ revision: 1 });
	expect(fake.messages.get(message)?.text).toContain(BODY);
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.showFirst);
	expect(r.jmap.sent).toEqual([]);
	expect((await askNow(r, ask.id))?.state).toBe("waiting");
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(fake.messages.get(message)?.buttons).toEqual([`show:${ask.id}`, `no:${ask.id}`]);
	expect(shownOf(r, ask.id)).toEqual({ at: null, revision: null });
	await chat.press(message, `show:${ask.id}`);
	expect(fake.messages.get(message)?.text).toContain(CHANGED);
	expect(shownOf(r, ask.id)).toEqual({ at: NOW, revision: 1 });
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.sending);
	const sent = await askNow(r, ask.id);
	expect(sent?.state).toBe("sent");
	expect(r.jmap.sent.map((one) => one.emailId)).toEqual([sent?.emailId ?? ""]);
});

test("a changed draft Telegram did not put away counts for no yes, and the minute cron puts it away", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();
	await chat.press(message, `show:${ask.id}`);
	await change(r, ask);
	fake.fail.add("editMessageText");
	await hideChanged(r.env, ask.id, NOW);
	expect(fake.messages.get(message)?.text).toContain(BODY);
	expect(shownOf(r, ask.id)).toEqual({ at: NOW, revision: 0 });
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.showFirst);
	expect(r.jmap.sent).toEqual([]);
	fake.fail.delete("editMessageText");
	await followAsks(r.env, NOW);
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(fake.messages.get(message)?.buttons).toEqual([`show:${ask.id}`, `no:${ask.id}`]);
	expect(shownOf(r, ask.id)).toEqual({ at: null, revision: null });
	expect((await askNow(r, ask.id))?.state).toBe("waiting");
});

test("a draft changed while Show draft puts it in the message is never marked shown, and goes at once", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();
	fake.onCall = async (method) => {
		if (method !== "editMessageText") return;
		fake.onCall = undefined;
		await change(r, ask);
	};
	await chat.press(message, `show:${ask.id}`);
	expect(chat.answered()).toBe(SAY.changed);
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(fake.messages.get(message)?.buttons).toEqual([`show:${ask.id}`, `no:${ask.id}`]);
	expect(shownOf(r, ask.id)).toEqual({ at: null, revision: null });
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.showFirst);
	expect(r.jmap.sent).toEqual([]);
});
