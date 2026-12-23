// The person said yes: send the draft now, as it is in Drafts now, if the agent still holds the mailbox.
import { isPaused } from "../auth/account.ts";
import { rememberCall, shielded } from "../mcp/activity.ts";
import { draftOf } from "../mail/drafts.ts";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { blocked, type ShieldKind } from "../core/shield.ts";
import { allows } from "../grants/rules.ts";
import { grantedMailboxes } from "../grants/store.ts";
import { MailServerError } from "../mail/server.ts";
import { markMailbox, withServer } from "../mailboxes/open.ts";
import { checkSend, NO_SENDER, sendableOf, sendNow, someRefused } from "../mail/sending.ts";
import { CHANGED, keepSlot, settleSlot, slotRefusal, slotsLastDay, takeSlot, turnedDown, UNSURE } from "../mail/slots.ts";
import { type Ask, finish } from "./store.ts";

const NO_GRANT = "This agent no longer has this mailbox.";
const NOT_A_DRAFT = "The draft is no longer in Drafts.";
const NOT_ITS_DRAFT = "The record that this agent wrote the draft is gone. The agent can write it again with draft_mail.";
export const PAUSED_YES = "Agents are paused, so nothing is sent. Resume them under Settings, then say yes again.";
/** Sends the draft of an ask that `decide` just moved to `running`; how it ended, in the ask's own words. The mail server's words (`more`) go to the person only. */
export async function runAsk(env: Env, ask: Ask, now: number): Promise<{ state: "sent" | "failed"; reason: string | null }> {
	const started = Date.now();
	// `block`: why it is now kept from going (a pause, the grant, a send rule), counted in the record (src/core/shield.ts).
	const end = async (state: "sent" | "failed", reason: string | null, more: string | null = null, block: ShieldKind | null = null) => {
		await finish(env.DB, ask.id, state, reason);
		await rememberCall(env.DB, {
			userId: ask.userId,
			clientId: ask.clientId,
			mailboxId: ask.mailboxId,
			tool: "send_mail",
			outcome: state === "sent" ? "done" : "failed",
			note: reason,
			detail: shielded({ draft: ask.emailId, ...(state === "sent" ? { sent: true } : {}) }, blocked(block)),
			at: now,
			ms: Date.now() - started,
		});
		return { state, reason: reason && more ? `${reason} ${more}` : reason };
	};
	// A pause stops everything agents started, a send the person now says yes to as well: they resume first.
	if (await isPaused(env.DB, ask.userId)) return end("failed", PAUSED_YES, null, "paused");
	const box = (await grantedMailboxes(env, ask.userId, ask.clientId, now)).find((one) => one.id === ask.mailboxId);
	if (!box) return end("failed", NO_GRANT, null, "no_mailbox");
	if (!allows(box.level, box.rules, "send")) return end("failed", NO_GRANT, null, "level");
	try {
		return await withServer(env, box, async (server) => {
			const mail = await server.shape();
			const draft = await sendableOf(server, mail, ask.emailId, box);
			if (!draft) return end("failed", NOT_A_DRAFT);
			if (!draft.identityId) return end("failed", NO_SENDER);
			// Only a draft this agent wrote is sent: without the record of that, nothing says whose it is or what it answers.
			const row = await draftOf(env.DB, ask.mailboxId, ask.emailId, ask.clientId);
			if (!row) return end("failed", NOT_ITS_DRAFT);
			// The send rules as they are now: the person may have narrowed them since the agent asked.
			const sent = await slotsLastDay(env.DB, ask.userId, ask.clientId, ask.mailboxId, now);
			const { refusal, reach } = await checkSend(env, server, box, ask.clientId, mail, draft, row.replyTo, sent, now);
			if (refusal) return end("failed", refusal.message, refusal.more, refusal.block);
			const at = now + Math.floor((Date.now() - started) / 1000);
			const slot = await takeSlot(env.DB, row, box, reach, at, ask.id);
			if (!slot) {
				const taken = await slotRefusal(env.DB, row, box, reach, at);
				return taken ? end("failed", taken.message, taken.more, taken.block) : end("failed", CHANGED);
			}
			let refused: string[];
			try {
				({ refused } = await sendNow(server, { ...draft, identityId: draft.identityId }));
			} catch (error) {
				await settleSlot(env.DB, slot, error);
				if (turnedDown(error)) throw error;
				// Not thrown on: whatever went wrong, the person is told the one thing that matters now.
				if (!(error instanceof MailServerError)) logFailure("send_unsure", error);
				return end("failed", UNSURE);
			}
			await keepSlot(env.DB, slot, reach, refused);
			return refused.length > 0 ? end("sent", someRefused(refused.length, draft.recipients.length), `Refused: ${refused.join(", ")}.`) : end("sent", null);
		});
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault === "refused") await markMailbox(env.DB, box);
		return end("failed", error.message, error.more);
	}
}
