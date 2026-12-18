// Edge cases for sends waiting in Telegram: shown draft cleanup when replaced, non-fatal callback acks, and truncated headers.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { type Ask, asksOf, decide } from "../asks/store.ts";
import { NOW, type Rig, USER } from "../testing/mcp.ts";
import { telegramRig } from "../testing/telegram.ts";
import { SAY } from "./copy.ts";
import { SHOWN_MINUTES } from "./facts.ts";
import { followAsk, followAsks } from "./follow.ts";
import { setSwitches } from "./link.ts";

afterEach(() => setSystemTime());

const BODY = "The quiet body of the draft";
const TO = "ada@there.example";

async function waitingSend(r: Rig, subject = "Quarterly numbers"): Promise<Ask> {
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: [TO], subject, body: BODY })).draft);
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft })).state).toBe("waiting_for_person");
	const ask = (await asksOf(r.db, USER)).find((one) => one.emailId === draft);
	if (!ask) throw new Error("no ask");
	return ask;
}

const stateOf = async (r: Rig, id: string) => (await asksOf(r.db, USER)).find((ask) => ask.id === id)?.state;

test("/waiting clears a shown draft before replacing its tracked message, and waits when redacting fails", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const first = fake.last();
	await chat.press(first, `show:${ask.id}`);
	expect(fake.messages.get(first)?.text).toContain(BODY);

	fake.fail.add("editMessageText");
	await chat.say("/waiting");
	expect(fake.last()).toBe(first);
	expect(r.db.sqlite.prepare("SELECT message_id, shown_at FROM telegram_message WHERE ask_id = ?").get(ask.id)).toEqual({
		message_id: first,
		shown_at: NOW,
	});

	fake.fail.delete("editMessageText");
	await chat.say("/waiting");
	const second = fake.last();
	expect(second).toBeGreaterThan(first);
	expect(fake.messages.get(first)?.text).not.toContain(BODY);
	expect(fake.messages.get(first)?.buttons).toEqual([]);
	expect(fake.messages.get(second)?.text).not.toContain(BODY);
	expect(fake.messages.get(second)?.buttons).toEqual([`show:${ask.id}`, `no:${ask.id}`]);
});

test("an approved send goes out even when the callback acknowledgement fails", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();
	await chat.press(message, `show:${ask.id}`);

	fake.fail.add("answerCallbackQuery");
	expect(await chat.press(message, `yes:${ask.id}`)).toBe(200);
	expect(r.jmap.sent).toHaveLength(1);
	expect(await stateOf(r, ask.id)).toBe("sent");
	expect(fake.messages.get(message)?.text).toContain("Sent");
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
});

test("a draft with a truncated subject is kept in the panel rather than approved from chat", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const longSubject = "A".repeat(350);
	const ask = await waitingSend(r, longSubject);
	const message = fake.last();

	await chat.press(message, `show:${ask.id}`);
	expect(chat.answered()).toBe(SAY.tooLong);
	expect(fake.messages.get(message)?.text).toContain(SAY.tooLong);
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(fake.messages.get(message)?.buttons).toEqual(["https://mailvalet.test/panel/approvals", `no:${ask.id}`]);

	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.showFirst);
	expect(r.jmap.sent).toEqual([]);
	expect(await stateOf(r, ask.id)).toBe("waiting");
});

test("a failed Hide keeps shown_at so followAsks still redacts the draft later", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();
	await chat.press(message, `show:${ask.id}`);
	expect(fake.messages.get(message)?.text).toContain(BODY);

	fake.fail.add("editMessageText");
	await chat.press(message, `hide:${ask.id}`);
	expect(chat.answered()).toBe(SAY.hideFailed);
	expect(fake.messages.get(message)?.text).toContain(BODY);
	expect(r.db.sqlite.prepare("SELECT shown_at FROM telegram_message WHERE ask_id = ?").get(ask.id)).toEqual({
		shown_at: NOW,
	});

	fake.fail.delete("editMessageText");
	const later = NOW + SHOWN_MINUTES * 60 + 1;
	setSystemTime(new Date(later * 1000));
	await followAsks(r.env, later);
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(r.db.sqlite.prepare("SELECT shown_at FROM telegram_message WHERE ask_id = ?").get(ask.id)).toEqual({
		shown_at: null,
	});
});

test("showDraft redacts a draft whose ask settles mid-edit after its tracking row is removed", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();

	fake.onCall = async (method) => {
		if (method !== "editMessageText") return;
		fake.onCall = undefined;
		await decide(r.db, USER, ask.id, false, NOW);
		await followAsk(r.env, ask.id, NOW);
	};

	await chat.press(message, `show:${ask.id}`);
	expect(chat.answered()).toBe(SAY.gone);
	expect(fake.messages.get(message)?.text).toContain("Declined");
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(fake.messages.get(message)?.buttons).toEqual([]);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM telegram_message").get()).toEqual({ n: 0 });
});
