// Sends waiting for the person's yes, in their chat. A message names the agent and the mailbox only. With Approve on, Show draft
// reads the draft from the mail server and puts it in the message; only then does a yes count, from that very message, for
// SHOWN_MINUTES, and only while the send is at the `revision` shown. The yes is the panel's: `decide` moves the ask
// `waiting -> running` once, then runAsk sends.
import { isPaused } from "../auth/account.ts";
import { draftsBy } from "../asks/drafts.ts";
import { runAsk } from "../asks/run.ts";
import { type Ask, ASK_COLUMNS, decide } from "../asks/store.ts";
import type { Env } from "../core/env.ts";
import { mayTry } from "../guards/attempts.ts";
import { telegramOn } from "./bot.ts";
import { SAY } from "./copy.ts";
import { approvalsOf, factsOf, SHOWN_MINUTES } from "./facts.ts";
import { endedOf, followAsk, hideChanged } from "./follow.ts";
import { askButtons, askSummary, draftView, endedView, shownButtons, tooLongButtons, tooLongView } from "./format.ts";
import { type Chat, chatOfUser } from "./link.ts";
import { editIn, sendTo, type Told } from "./send.ts";

/** Sends told in a chat an hour; past it, one line points to /waiting, then notices go by email. */
const ASKS_AN_HOUR = 20;

/** A send that still waits, of this person. */
const waitingAsk = (db: D1Database, userId: string, askId: string, now: number): Promise<Ask | null> =>
	db.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE id = ?1 AND user_id = ?2 AND state = 'waiting' AND expires_at > ?3`).bind(askId, userId, now).first<Ask>();

type Prior = { chatId: number; messageId: number; shownAt: number | null };
const UNSHOWN = "UPDATE telegram_message SET shown_at = NULL, shown_revision = NULL WHERE ask_id = ?1 AND message_id = ?2";

/** Posts the send's message and keeps which message it is, so it can follow the answer; a message posted before stops counting. */
export async function postAsk(env: Env, chat: Chat, ask: Ask, now: number): Promise<Told> {
	const facts = await factsOf(env.DB, ask);
	const prior = await env.DB.prepare("SELECT chat_id AS chatId, message_id AS messageId, shown_at AS shownAt FROM telegram_message WHERE ask_id = ?1").bind(ask.id).first<Prior>();
	if (prior && prior.shownAt !== null) {
		const cleared = await editIn(env, prior.chatId, prior.messageId, askSummary(facts, now));
		if (cleared === "failed") return { state: "failed" };
		if (cleared === "gone") return { state: "gone" };
		await env.DB.prepare(UNSHOWN).bind(ask.id, prior.messageId).run();
	}
	const told = await sendTo(env, chat.chatId, askSummary(facts, now), askButtons(ask.id, chat.approve, approvalsOf(env)));
	if (told.state === "delivered") {
		await env.DB.prepare(
			`INSERT INTO telegram_message (ask_id, user_id, chat_id, message_id) VALUES (?1, ?2, ?3, ?4)
			ON CONFLICT (ask_id) DO UPDATE SET chat_id = excluded.chat_id, message_id = excluded.message_id, shown_at = NULL, shown_revision = NULL`,
		)
			.bind(ask.id, ask.userId, chat.chatId, told.messageId)
			.run();
	}
	return told;
}

/** Tells a new send in the person's chat; false when it did not (no chat, asks off, past the hour's count, or failed), so email does. */
export async function tellAsk(env: Env, ask: Ask, now: number): Promise<boolean> {
	if (!telegramOn(env)) return false;
	const chat = await chatOfUser(env, ask.userId);
	if (!chat?.asks) return false;
	if (await mayTry(env.DB, `tg-ask:${ask.userId}`, ASKS_AN_HOUR, now)) return (await postAsk(env, chat, ask, now)).state === "delivered";
	if (!(await mayTry(env.DB, `tg-ask-more:${ask.userId}`, 1, now))) return false;
	return (await sendTo(env, chat.chatId, SAY.moreAsks)).state === "delivered";
}

type Kept = { shownAt: number | null; shownRevision: number | null };

/** The kept message of a send, when it is this one in this chat: a press on any other message is out of date. */
const keptAs = (db: D1Database, askId: string, chatId: number, messageId: number): Promise<Kept | null> =>
	db.prepare("SELECT shown_at AS shownAt, shown_revision AS shownRevision FROM telegram_message WHERE ask_id = ?1 AND chat_id = ?2 AND message_id = ?3").bind(askId, chatId, messageId).first<Kept>();

/** Marks the draft of `revision` shown, only while the send waits at it and no edit holds it (src/asks/edit.ts). */
const SHOWN =
	"UPDATE telegram_message SET shown_at = ?4, shown_revision = ?5 WHERE ask_id = ?1 AND chat_id = ?2 AND message_id = ?3 AND EXISTS (SELECT 1 FROM ask WHERE id = ?1 AND state = 'waiting' AND expires_at > ?4 AND revision = ?5 AND coalesce(edit_until, 0) <= ?4)";
/** A draft that could not be put away: shown at no revision, so no yes counts and the minute cron hides it. */
const LEFT_SHOWN =
	"INSERT INTO telegram_message (ask_id, user_id, chat_id, message_id, shown_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (ask_id) DO UPDATE SET shown_at = excluded.shown_at, shown_revision = NULL WHERE chat_id = excluded.chat_id AND message_id = excluded.message_id";

/** Show draft: puts the draft as the mail server holds it now in the message. What the press is answered with. */
export async function showDraft(env: Env, chat: Chat, askId: string, messageId: number, now: number): Promise<string | undefined> {
	if (!chat.approve) return SAY.approveOff;
	if (!(await keptAs(env.DB, askId, chat.chatId, messageId))) return SAY.notNewest;
	const ask = await waitingAsk(env.DB, chat.userId, askId, now);
	if (!ask) {
		await followAsk(env, askId, now);
		return SAY.gone;
	}
	const draft = (await draftsBy(env, chat.userId, [ask])).get(ask.mailboxId)?.get(ask.emailId);
	if (!draft) return SAY.unreadable;
	if (!(await keptAs(env.DB, askId, chat.chatId, messageId))) return SAY.notNewest;
	if (!(await waitingAsk(env.DB, chat.userId, askId, now))) {
		await followAsk(env, askId, now);
		return SAY.gone;
	}
	const facts = await factsOf(env.DB, ask);
	const view = draftView(facts, draft, now);
	if (!view) {
		await editIn(env, chat.chatId, messageId, tooLongView(facts, now), tooLongButtons(ask.id, approvalsOf(env)));
		return SAY.tooLong;
	}
	// Marked shown only once the person can read it: a press of Send it before that finds nothing shown.
	if ((await editIn(env, chat.chatId, messageId, view, shownButtons(ask.id))) !== "edited") return SAY.unreadable;
	const { meta } = await env.DB.prepare(SHOWN).bind(askId, chat.chatId, messageId, now, ask.revision).run();
	if (meta.changes > 0) return undefined;
	// The ask settled, its draft changed or the kept message changed mid-edit: the draft goes at once.
	const latest = await env.DB.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE id = ?1 AND user_id = ?2`).bind(askId, chat.userId).first<Ask>();
	const ended = endedOf(latest, now);
	const current = !ended && (await keptAs(env.DB, askId, chat.chatId, messageId)) !== null;
	const back = ended ? endedView(ended.word, latest ? facts : null, ended.reason) : askSummary(facts, now);
	const cleared = await editIn(env, chat.chatId, messageId, back, current ? askButtons(askId, chat.approve, approvalsOf(env)) : undefined);
	if (cleared === "failed") await env.DB.prepare(LEFT_SHOWN).bind(askId, chat.userId, chat.chatId, messageId, now).run();
	return ended ? SAY.gone : current ? SAY.changed : SAY.notNewest;
}

/** Hide: the message goes back to the send without its draft. */
export async function hideDraft(env: Env, chat: Chat, askId: string, messageId: number, now: number): Promise<string | undefined> {
	if (!(await keptAs(env.DB, askId, chat.chatId, messageId))) return SAY.notNewest;
	const ask = await waitingAsk(env.DB, chat.userId, askId, now);
	if (!ask) {
		await followAsk(env, askId, now);
		return SAY.gone;
	}
	const edited = await editIn(env, chat.chatId, messageId, askSummary(await factsOf(env.DB, ask), now), askButtons(ask.id, chat.approve, approvalsOf(env)));
	if (edited === "failed") return SAY.hideFailed;
	await env.DB.prepare(UNSHOWN).bind(askId, messageId).run();
	return undefined;
}

/** Decline: no draft needs to be read for a no. */
export async function declineFromChat(env: Env, chat: Chat, askId: string, now: number): Promise<string> {
	const ask = await decide(env.DB, chat.userId, askId, false, now);
	await followAsk(env, askId, now);
	return ask ? "Declined" : SAY.gone;
}

/**
 * Send it. Counts only with Approve on, from the kept message of the send, shown no more than SHOWN_MINUTES ago, while agents are
 * not paused, and for the revision shown; a press that fails any of these sends nothing. `answer` answers the press, once, before
 * the mail goes.
 */
export async function yesFromChat(env: Env, chat: Chat, askId: string, messageId: number, now: number, answer: (text: string) => Promise<unknown>): Promise<void> {
	const kept = await keptAs(env.DB, askId, chat.chatId, messageId);
	const refusal = !chat.approve
		? SAY.approveOff
		: !kept
			? SAY.notNewest
			: kept.shownAt === null
				? SAY.showFirst
				: kept.shownAt < now - SHOWN_MINUTES * 60
					? SAY.shownOld
					: (await isPaused(env.DB, chat.userId))
						? SAY.pausedYes
						: null;
	const shown = kept?.shownRevision ?? null;
	if (refusal || shown === null) {
		await answer(refusal ?? SAY.showFirst);
		return;
	}
	const ask = await decide(env.DB, chat.userId, askId, true, now, null, shown);
	if (!ask) {
		const still = await waitingAsk(env.DB, chat.userId, askId, now);
		// Changed in the panel since it was shown: the new draft is shown first.
		const changed = still !== null && still.revision !== shown;
		await answer(changed ? SAY.showFirst : SAY.gone).catch(() => {});
		await (changed ? hideChanged(env, askId, now) : followAsk(env, askId, now));
		return;
	}
	await answer(SAY.sending).catch(() => {});
	await editIn(env, chat.chatId, messageId, `${askSummary(await factsOf(env.DB, ask), now)}\n\n${SAY.sending}`);
	await runAsk(env, ask, now);
	await followAsk(env, askId, now);
}
