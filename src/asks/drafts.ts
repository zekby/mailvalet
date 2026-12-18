// The drafts of waiting sends, read from the mail server as it holds them now: what the person reads before a yes, in the panel
// (src/panel/routes/asks.ts) and in Telegram (src/telegram/asks.ts).
import type { Env } from "../core/env.ts";
import { addressesOf } from "../mail/model.ts";
import { MailServerError } from "../mail/server.ts";
import { markMailbox, withServer } from "../mailboxes/open.ts";
import { type Mailbox, mailboxOf } from "../mailboxes/store.ts";
import { bodyOf } from "../tools/read.ts";
import type { Ask } from "./store.ts";

/** A waiting send's text is shown in full up to this; past it `cut` tells the person they did not see all of it. */
const DRAFT_CHARS = 200_000;

/** A draft as the person reads it. `cut`: the text is longer than what is shown. */
export type DraftView = { from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; cut: boolean; files: string[] };

/** Drafts by mail id. */
export type Drafts = Map<string, DraftView>;

/** The drafts of the waiting asks of one mailbox, read from the mail server in one request; none when it does not answer. */
export async function draftsOf(env: Env, box: Mailbox, asks: Ask[]): Promise<Drafts> {
	const drafts: Drafts = new Map();
	if (box.error || asks.length === 0) return drafts;
	try {
		for (const mail of await withServer(env, box, (server) => server.fulls(asks.map((ask) => ask.emailId), false))) {
			const text = bodyOf(mail);
			drafts.set(mail.id, {
				from: mail.from?.[0]?.email ?? "",
				to: addressesOf(mail.to),
				cc: addressesOf(mail.cc),
				bcc: addressesOf(mail.bcc),
				subject: mail.subject ?? "",
				text: text.slice(0, DRAFT_CHARS),
				cut: text.length > DRAFT_CHARS,
				files: mail.attachments.map((file, index) => file.name ?? `file ${index + 1}`),
			});
		}
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault === "refused") await markMailbox(env.DB, box);
	}
	return drafts;
}

/** The drafts of some waiting asks, by mailbox id: one request to each mail server. */
export async function draftsBy(env: Env, userId: string, waiting: Ask[]): Promise<Map<string, Drafts>> {
	const mailboxIds = [...new Set(waiting.map((ask) => ask.mailboxId))];
	const read = await Promise.all(
		mailboxIds.map(async (id) => {
			const box = await mailboxOf(env.DB, userId, id);
			const drafts: Drafts = box ? await draftsOf(env, box, waiting.filter((ask) => ask.mailboxId === id)) : new Map();
			return [id, drafts] as const;
		}),
	);
	return new Map(read);
}
