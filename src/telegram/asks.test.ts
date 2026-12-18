// Sends waiting, in the person's chat: told by name only, a draft only after Show draft with Approve on, and a yes only after that.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { setPaused } from "../auth/account.ts";
import { noticeAsk } from "../asks/notice.ts";
import { runAsk } from "../asks/run.ts";
import { type Ask, asksOf, BY_MANAGER, decide, withdraw } from "../asks/store.ts";
import { DAY_SECONDS } from "../core/env.ts";
import type { Mail } from "../mail/send.ts";
import { addUser } from "../testing/d1.ts";
import { AGENT, NOW, type Rig, USER } from "../testing/mcp.ts";
import { CHAT, telegramRig } from "../testing/telegram.ts";
import { SAY } from "./copy.ts";
import { SHOWN_MINUTES } from "./facts.ts";
import { followAsk, followAsks } from "./follow.ts";
import { makeLink, setSwitches } from "./link.ts";

afterEach(() => setSystemTime());

const SUBJECT = "Quarterly numbers";
const BODY = "The quiet body of the draft";
const TO = "ada@there.example";

/** An agent drafts a mail and asks to send it; the ask. */
async function waitingSend(r: Rig, subject = SUBJECT): Promise<Ask> {
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: [TO], subject, body: BODY })).draft);
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft })).state).toBe("waiting_for_person");
	const ask = (await asksOf(r.db, USER)).find((one) => one.emailId === draft);
	if (!ask) throw new Error("no ask");
	return ask;
}

const stateOf = async (r: Rig, id: string) => (await asksOf(r.db, USER)).find((ask) => ask.id === id)?.state;

test("a waiting send is told in the chat by names only, and by email only when the chat does not take it", async () => {
	const { r, fake } = await telegramRig();
	const ask = await waitingSend(r);
	const told = fake.messages.get(fake.last());
	expect(told?.text).toContain("me@example.com");
	for (const kept of [SUBJECT, BODY, TO]) expect(told?.text).not.toContain(kept);
	expect(told?.buttons).toEqual(["https://mailvalet.test/panel/approvals", `no:${ask.id}`]);
	const mails: Mail[] = [];
	const send = async (mail: Mail) => {
		mails.push(mail);
	};
	await noticeAsk(r.env, ask, "me@example.com", NOW, send);
	expect(mails).toEqual([]);
	fake.blocked.add(CHAT);
	await noticeAsk(r.env, ask, "me@example.com", NOW, send);
	expect(mails).toHaveLength(1);
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM telegram_chat").get()).toEqual({ n: 0 });
});

test("Send it counts only with Approve on, after Show draft, from that message, while agents are not paused, and once", async () => {
	const { r, fake, chat } = await telegramRig();
	const ask = await waitingSend(r);
	const message = fake.last();
	await chat.press(message, `show:${ask.id}`);
	expect(chat.answered()).toBe(SAY.approveOff);
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.approveOff);
	await setSwitches(r.db, USER, { approve: true });
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.showFirst);
	await chat.press(message + 1000, `show:${ask.id}`);
	expect(chat.answered()).toBe(SAY.notNewest);
	await chat.press(message, `show:${ask.id}`);
	const shown = fake.messages.get(message);
	expect(shown?.text).toContain(`<code>${SUBJECT}</code>`);
	expect(shown?.text).toContain(`<code>${TO}</code>`);
	expect(shown?.text).toContain("<pre>");
	expect(shown?.text).toContain(BODY);
	expect(shown?.buttons).toEqual([`yes:${ask.id}`, `no:${ask.id}`, `hide:${ask.id}`]);
	await chat.press(message + 1000, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.notNewest);
	await setPaused(r.db, USER, true, NOW);
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.pausedYes);
	expect(await stateOf(r, ask.id)).toBe("waiting");
	await setPaused(r.db, USER, false, NOW);
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.sending);
	expect(r.jmap.sent).toHaveLength(1);
	expect(await stateOf(r, ask.id)).toBe("sent");
	const ended = fake.messages.get(message);
	expect(ended?.text).toContain("Sent");
	for (const kept of [SUBJECT, BODY, TO]) expect(ended?.text).not.toContain(kept);
	expect(ended?.buttons).toEqual([]);
	// Telegram posts the same press again: nothing more is sent.
	await chat.press(message, `yes:${ask.id}`);
	expect(r.jmap.sent).toHaveLength(1);
	// What D1 keeps names no subject, text or recipient.
	const kept = JSON.stringify(["telegram_chat", "telegram_link", "telegram_message", "activity", "ask"].map((table) => r.db.sqlite.prepare(`SELECT * FROM ${table}`).all()));
	for (const words of [SUBJECT, BODY, TO]) expect(kept).not.toContain(words);
});

test("a draft shown too long counts no more, and the minute cron hides it", async () => {
	const { r, fake, chat } = await telegramRig();
	await setSwitches(r.db, USER, { approve: true });
	const ask = await waitingSend(r);
	const message = fake.last();
	await chat.press(message, `show:${ask.id}`);
	expect(fake.messages.get(message)?.text).toContain(BODY);
	const later = NOW + SHOWN_MINUTES * 60 + 1;
	setSystemTime(new Date(later * 1000));
	await chat.press(message, `yes:${ask.id}`);
	expect(chat.answered()).toBe(SAY.shownOld);
	await followAsks(r.env, later);
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
	expect(fake.messages.get(message)?.buttons).toEqual([`show:${ask.id}`, `no:${ask.id}`]);
	expect(r.jmap.sent).toEqual([]);
	// Hide does the same at once.
	await chat.press(message, `show:${ask.id}`);
	await chat.press(message, `hide:${ask.id}`);
	expect(fake.messages.get(message)?.text).not.toContain(BODY);
});

test("Decline needs no draft, and a send's message follows an answer given anywhere else", async () => {
	const { r, fake, chat } = await telegramRig();
	const declined = await waitingSend(r, "One");
	const first = fake.last();
	await chat.press(first, `no:${declined.id}`);
	expect(await stateOf(r, declined.id)).toBe("declined");
	expect(fake.messages.get(first)?.text).toContain("Declined");
	const sends = new Map<string, { ask: Ask; message: number }>();
	for (const subject of ["Panel", "Manager", "Agent", "Time"]) sends.set(subject, { ask: await waitingSend(r, subject), message: fake.last() });
	const id = (subject: string): string => sends.get(subject)?.ask.id ?? "";
	const running = await decide(r.db, USER, id("Panel"), true, NOW);
	if (!running) throw new Error("not waiting");
	await runAsk(r.env, running, NOW);
	await followAsk(r.env, id("Panel"), NOW);
	await decide(r.db, USER, id("Manager"), false, NOW, BY_MANAGER);
	await withdraw(r.db, id("Agent"), USER, AGENT, NOW);
	await followAsks(r.env, NOW + 8 * DAY_SECONDS);
	const text = (subject: string): string => fake.messages.get(sends.get(subject)?.message ?? 0)?.text ?? "";
	expect(text("Panel")).toContain("Sent");
	expect(text("Manager")).toContain("Declined by a manager");
	expect(text("Agent")).toContain("Withdrawn by the agent");
	expect(text("Time")).toContain("Expired");
	expect(r.db.sqlite.prepare("SELECT count(*) AS n FROM telegram_message").get()).toEqual({ n: 0 });
});

test("another person's chat answers nothing of this person's sends", async () => {
	const { r, fake, chat } = await telegramRig();
	const ask = await waitingSend(r);
	const message = fake.last();
	addUser(r.db, "u2");
	await chat.say(`/start ${await makeLink(r.db, "u2", NOW)}`, 99);
	await chat.press(message, `no:${ask.id}`, { chat: 99 });
	expect(chat.answered()).toBe(SAY.gone);
	expect(await stateOf(r, ask.id)).toBe("waiting");
});
