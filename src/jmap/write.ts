// Changing a mailbox over JMAP: drafts, sending a draft, and sorting mail.
import type { NewDraft } from "../mail/model.ts";
import { MailServerError } from "../mail/server.ts";
import { CAPABILITY, call, type Conn } from "./client.ts";

type SetAnswer = { created?: Record<string, { id: string }>; notCreated?: Record<string, { type?: string; description?: string }>; notUpdated?: Record<string, { type?: string; description?: string }> };

const failed = (what: string, error: { type?: string; description?: string } | undefined): MailServerError =>
	new MailServerError("method", `The mail server refused ${what}.`, error?.type ?? null, `It said: ${error?.description ?? error?.type ?? "no reason given"}.`);

/** Writes a draft into Drafts; the id of the new mail. */
export async function createDraft(conn: Conn, draft: NewDraft): Promise<string> {
	const email = {
		mailboxIds: { [draft.draftsId]: true },
		keywords: { $draft: true, $seen: true },
		from: [draft.from],
		to: draft.to,
		...(draft.cc.length > 0 ? { cc: draft.cc } : {}),
		...(draft.bcc.length > 0 ? { bcc: draft.bcc } : {}),
		subject: draft.subject,
		...(draft.inReplyTo ? { inReplyTo: draft.inReplyTo } : {}),
		...(draft.references ? { references: draft.references } : {}),
		textBody: [{ partId: "text", type: "text/plain" }],
		htmlBody: [{ partId: "html", type: "text/html" }],
		bodyValues: { text: { value: draft.text }, html: { value: draft.html } },
		...(draft.attachments.length > 0 ? { attachments: draft.attachments.map((file) => ({ blobId: file.blobId, type: file.type, name: file.name, disposition: "attachment" })) } : {}),
	};
	const answer = (await call(conn, [["Email/set", { create: { draft: email } }, "d"]])).d as SetAnswer;
	const id = answer.created?.draft?.id;
	if (!id) throw failed("the draft", answer.notCreated?.draft);
	return id;
}

/** Removes mails for good. Used only for a draft Mailvalet wrote and is replacing. */
export async function destroyMails(conn: Conn, ids: readonly string[]): Promise<void> {
	if (ids.length > 0) await call(conn, [["Email/set", { destroy: [...ids] }, "x"]]);
}

/**
 * Sends a draft as one of the mailbox's identities. On success the same request moves it from Drafts to Sent and clears its draft
 * mark, so a mail that left is never left looking unsent.
 */
export async function submit(conn: Conn, emailId: string, identityId: string, move: { draftsId: string; sentId: string | null }): Promise<void> {
	const moved: Record<string, unknown> = { [`mailboxIds/${move.draftsId}`]: null, "keywords/$draft": null };
	if (move.sentId) moved[`mailboxIds/${move.sentId}`] = true;
	const answers = await call(conn, [["EmailSubmission/set", { create: { send: { emailId, identityId } }, onSuccessUpdateEmail: { "#send": moved } }, "s"]], [CAPABILITY.core, CAPABILITY.mail, CAPABILITY.submission]);
	const answer = answers.s as SetAnswer;
	if (!answer.created?.send) throw failed("the send", answer.notCreated?.send);
	const update = answers["s+"] as SetAnswer | undefined;
	if (update && !update.notUpdated) return;
	// The mail left; only the move failed or was not answered. Best effort: a failure here must not report the send as failed.
	await patchMails(conn, { [emailId]: moved }).catch(() => undefined);
}

/** JMAP patches by mail id, such as `{ "keywords/$seen": true }`; the ids the server did not change. */
export async function patchMails(conn: Conn, patches: Record<string, Record<string, unknown>>): Promise<string[]> {
	if (Object.keys(patches).length === 0) return [];
	const answer = (await call(conn, [["Email/set", { update: patches }, "u"]])).u as SetAnswer;
	return Object.keys(answer.notUpdated ?? {});
}

/** JMAP patch of a move: out of each folder the agent sees (all when its rules name none), into `target`. */
export function movePatch(inFolders: readonly string[], target: string, visible: readonly string[] | null): Record<string, boolean | null> {
	const out = inFolders.filter((id) => id !== target && (visible === null || visible.includes(id)));
	return { ...Object.fromEntries(out.map((id) => [`mailboxIds/${id}`, null])), [`mailboxIds/${target}`]: true };
}
