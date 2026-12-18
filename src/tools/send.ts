// send_mail: sends a draft this agent wrote, inside the grant's send rules. Under an ask-first grant, or when the agent asks for
// it, the send waits for the person's yes in their panel.
import * as z from "zod";
import { askAnswer, SEND_ANSWER } from "../asks/answer.ts";
import { noticeAsk } from "../asks/notice.ts";
import { askOfDraft, dropWaiting, holdSend, settleAsks, waitingSends } from "../asks/store.ts";
import { draftOf, forgetDraft, rememberDraft } from "../mail/drafts.ts";
import { daySpent, sendGate, sendRefusal, sendsADay } from "../grants/rules.ts";
import type { Sent } from "../mail/server.ts";
import { answeredOf, DRAFT_GONE, NO_SENDER, sendableOf, sendNow, someRefused } from "../mail/sending.ts";
import { CHANGED, keepSlot, settleSlot, slotsLastDay, takeSlot, turnedDown, UNSURE } from "../mail/slots.ts";
import { NO_DRAFT } from "./draft.ts";
import { boxTool, Limit, panelUrl, Told, WAIT, waitFor } from "./kit.ts";

export const sendMail = boxTool({
	name: "send_mail",
	title: "Send mail",
	description:
		"Sends a draft this agent wrote with draft_mail. Under an ask-first grant, or with `ask_first`, it waits for the person's yes: the answer says `waiting_for_person`, and the same call later tells what they chose.",
	need: "send",
	access: "write",
	destructive: true,
	openWorld: true,
	input: {
		draft: z.string().max(200).describe("A `draft` id from draft_mail"),
		ask_first: z.boolean().optional().describe("Waits for the person's yes"),
		wait_seconds: WAIT.optional().describe("While it waits for the person, how long to wait for their answer"),
	},
	output: SEND_ANSWER,
	run: async (ctx, args) => {
		const { env, box, caller, server, now } = ctx;
		const approvals = panelUrl(env, "approvals");
		await settleAsks(env.DB, caller.userId, now);
		const before = await askOfDraft(env.DB, box.id, args.draft, caller.clientId);
		if (before) {
			const answered = await waitFor(before.state === "waiting" ? (args.wait_seconds ?? 0) : 0, async () => {
				const ask = await askOfDraft(env.DB, box.id, args.draft, caller.clientId);
				return ask && ask.state !== "waiting" && ask.state !== "running" ? ask : null;
			});
			return askAnswer(answered ?? (await askOfDraft(env.DB, box.id, args.draft, caller.clientId)) ?? before, approvals);
		}
		const row = await draftOf(env.DB, box.id, args.draft, caller.clientId);
		if (!row) throw new Limit(NO_DRAFT);
		const mail = await server.shape();
		const draft = await sendableOf(server, mail, args.draft);
		if (!draft) {
			await forgetDraft(env.DB, box.id, args.draft);
			throw new Limit(DRAFT_GONE);
		}
		const asks = sendGate(box.level) === "ask" || args.ask_first === true;
		const counted = (await slotsLastDay(env.DB, caller.userId, caller.clientId, box.id, now)) + (asks ? await waitingSends(env.DB, caller.userId, caller.clientId, box.id) : 0);
		const out = { from: draft.from, recipients: draft.recipients, answered: await answeredOf(server, box.rules, mail.folders, now, row.replyTo, env.MAIL_FROM) };
		const refusal = sendRefusal(box.rules, out, mail.identities.map((identity) => identity.email), counted);
		if (refusal) throw new Limit(refusal.message, refusal.more, refusal.block);
		if (!draft.identityId) throw new Limit(NO_SENDER);
		if (asks) {
			const held = await holdSend(env.DB, { userId: caller.userId, clientId: caller.clientId, mailboxId: box.id, emailId: args.draft }, now);
			if (!held) throw new Limit(NO_DRAFT);
			const { ask, made } = held;
			if (made) await noticeAsk(env, caller.userId, caller.clientId, box.address, now);
			return askAnswer(ask, approvals);
		}
		const fresh = await ctx.again();
		const slot = await takeSlot(env.DB, row, fresh.box, fresh.now);
		if (!slot) {
			if (await slotsLastDay(env.DB, caller.userId, caller.clientId, box.id, fresh.now) < sendsADay(box.rules)) throw new Limit(CHANGED);
			const spent = daySpent(box.rules);
			throw new Limit(spent.message, null, spent.block);
		}
		let sent: Sent;
		try {
			sent = await sendNow(server, { ...draft, identityId: draft.identityId });
		} catch (error) {
			await settleSlot(env.DB, slot, error);
			if (!turnedDown(error)) throw new Limit(UNSURE);
			await rememberDraft(env.DB, row, box.authRevision);
			throw error;
		}
		await keepSlot(env.DB, slot);
		await dropWaiting(env.DB, box.id, args.draft);
		const base = { draft: args.draft, state: "sent" as const, from: draft.from };
		const refused = [...new Set(sent.refused.map((one) => one.toLowerCase()))];
		if (refused.length === 0) return new Told({ ...base, to: draft.recipients }, { draft: args.draft, sent: true });
		// It left to the others: the draft is gone, and sending again would reach them twice.
		const to = draft.recipients.filter((one) => !refused.includes(one));
		return new Told({ ...base, to, refused, note: someRefused(refused.length, draft.recipients.length) }, { draft: args.draft, sent: true, refused: refused.length });
	},
});
