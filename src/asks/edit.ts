// The person changes a waiting send's subject and text in the panel. The draft is written again on the mail server with all else it
// had (sender, recipients, the mail it answers, its files), then the send and its draft record move to the new draft in one batch.
// An edit holds its send (`edit_lock`, `edit_until`) and names the `revision` it started from: a yes waits for it (`decide`), and
// an edit from an older view, or one while another runs, is refused. The old draft is removed after; a new draft the send could
// not move to is removed instead. The send keeps its id and its end.
import { randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { folderOfRole, senderName } from "../mail/model.ts";
import { type Fault, FORWARD_BYTES_MAX, type MailServer, MailServerError } from "../mail/server.ts";
import { markMailbox, withServer } from "../mailboxes/open.ts";
import { type Mailbox, mailboxOf } from "../mailboxes/store.ts";
import { htmlOfText } from "../text/markdown.ts";
import { bodyCut } from "../tools/read.ts";
import { type Ask, ASK_COLUMNS } from "./store.ts";

/** How long one edit holds its send: past it, a yes or another edit may go on. */
export const HOLD_SECONDS = 60;
const LOCK_BYTES = 12;

export type DraftEdit = { revision: number; subject: string; text: string };
export type EditRefusal = "not_found" | "not_waiting" | "stale" | "busy" | "no_draft" | "cut" | "too_large";
export type EditDone = { revision: number } | { error: EditRefusal | Fault; said: string };

const SAID: Record<EditRefusal, string> = {
	not_found: "That is no longer here.",
	not_waiting: "This send no longer waits for an answer.",
	stale: "The draft changed since you opened it. Read it again before you change it.",
	busy: "The draft is being changed right now. Try again in a moment.",
	no_draft: "The draft is no longer in Drafts.",
	cut: "The draft is longer than Mailvalet reads, so it cannot be changed here. Change it in your mail app.",
	too_large: `Its files are more than ${FORWARD_BYTES_MAX} bytes together, so it cannot be written again here. Change it in your mail app.`,
};

const refusal = (error: EditRefusal): EditDone => ({ error, said: SAID[error] });

/** Holds the send for this edit, while it waits and is at `revision`; why not when it cannot. */
async function hold(db: D1Database, userId: string, id: string, revision: number, lock: string, now: number): Promise<Ask | EditRefusal> {
	const held = await db
		.prepare(`UPDATE ask SET edit_lock = ?5, edit_until = ?4 + ${HOLD_SECONDS} WHERE id = ?1 AND user_id = ?2 AND state = 'waiting' AND expires_at > ?4 AND revision = ?3 AND coalesce(edit_until, 0) <= ?4 RETURNING ${ASK_COLUMNS}`)
		.bind(id, userId, revision, now, lock)
		.first<Ask>();
	if (held) return held;
	const ask = await db.prepare(`SELECT ${ASK_COLUMNS} FROM ask WHERE id = ?1 AND user_id = ?2`).bind(id, userId).first<Ask>();
	if (!ask) return "not_found";
	if (ask.state !== "waiting" || ask.expiresAt <= now) return "not_waiting";
	return ask.revision === revision ? "busy" : "stale";
}

async function release(db: D1Database, id: string, lock: string): Promise<void> {
	await db.prepare("UPDATE ask SET edit_lock = NULL, edit_until = NULL WHERE id = ?1 AND edit_lock = ?2").bind(id, lock).run();
}

/**
 * Moves the send and its draft record to `newId` in one batch, only while this edit still holds the waiting send. The old id stays
 * an alias of the send. The new `revision` lands with the lock's release, so a yes in the chat for the draft shown before fails.
 */
async function moveTo(db: D1Database, ask: Ask, lock: string, newId: string): Promise<boolean> {
	const [moved] = await db.batch<{ id: string }>([
		db
			.prepare("UPDATE ask SET email_id = ?3, revision = revision + 1, edit_lock = NULL, edit_until = NULL WHERE id = ?1 AND edit_lock = ?2 AND state = 'waiting' AND email_id = ?4 RETURNING id")
			.bind(ask.id, lock, newId, ask.emailId),
		db
			.prepare("INSERT INTO ask_alias (mailbox_id, email_id, ask_id) SELECT ?1, ?2, ?4 WHERE EXISTS (SELECT 1 FROM ask WHERE id = ?4 AND email_id = ?3) ON CONFLICT DO NOTHING")
			.bind(ask.mailboxId, ask.emailId, newId, ask.id),
		db.prepare("UPDATE draft SET email_id = ?3 WHERE mailbox_id = ?1 AND email_id = ?2 AND EXISTS (SELECT 1 FROM ask WHERE id = ?4 AND email_id = ?3)").bind(ask.mailboxId, ask.emailId, newId, ask.id),
	]);
	return (moved?.results.length ?? 0) > 0;
}

/** Writes the draft again with the new subject and text, and moves the send to it. */
async function rewrite(db: D1Database, server: MailServer, ask: Ask, lock: string, edit: DraftEdit): Promise<EditDone> {
	const shape = await server.shape();
	const draftsId = folderOfRole(shape.folders, "drafts")?.id;
	const [mail] = await server.fulls([ask.emailId], false);
	const sender = mail?.from?.[0];
	if (!draftsId || !mail || !sender || mail.mailboxIds[draftsId] !== true) return refusal("no_draft");
	if (bodyCut(mail)) return refusal("cut");
	if (mail.attachments.reduce((sum, file) => sum + file.size, 0) > FORWARD_BYTES_MAX) return refusal("too_large");
	const newId = await server.createDraft({
		draftsId,
		from: { email: sender.email, name: senderName(sender.name) },
		to: mail.to ?? [],
		cc: mail.cc ?? [],
		bcc: mail.bcc ?? [],
		subject: edit.subject,
		text: edit.text,
		html: htmlOfText(edit.text),
		inReplyTo: mail.inReplyTo?.length ? mail.inReplyTo : null,
		references: mail.references?.length ? mail.references : null,
		attachments: mail.attachments.map((file) => ({ blobId: file.blobId, type: file.type, name: file.name })),
	});
	if (!(await moveTo(db, ask, lock, newId))) {
		await server.destroyMails([newId]).catch(() => undefined);
		return refusal("not_waiting");
	}
	await server.destroyMails([ask.emailId]).catch(() => undefined);
	return { revision: ask.revision + 1 };
}

export async function editDraft(env: Env, userId: string, id: string, edit: DraftEdit, now: number): Promise<EditDone> {
	const lock = randomId(LOCK_BYTES);
	const held = await hold(env.DB, userId, id, edit.revision, lock, now);
	if (typeof held === "string") return refusal(held);
	let box: Mailbox | null = null;
	try {
		box = await mailboxOf(env.DB, userId, held.mailboxId);
		if (!box) return refusal("not_found");
		return await withServer(env, box, (server) => rewrite(env.DB, server, held, lock, edit));
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault === "refused" && box) await markMailbox(env.DB, box);
		return { error: error.fault, said: error.whole };
	} finally {
		await release(env.DB, held.id, lock);
	}
}
