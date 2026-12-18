// The drafts agents wrote through Mailvalet (`draft` in migrations/0000_init.sql). send_mail sends only these, and only for the agent
// that wrote them, so a draft the person wrote is never sent by an agent.

export type DraftRow = { mailboxId: string; emailId: string; userId: string; clientId: string; replyTo: string | null; createdAt: number };

const COLUMNS = "mailbox_id AS mailboxId, email_id AS emailId, user_id AS userId, client_id AS clientId, reply_to AS replyTo, created_at AS createdAt";

/**
 * Keeps the draft only while the mailbox is still the connection `authRevision` names: a draft id of a server the mailbox moved
 * away from (src/mailboxes/store.ts `moveMailbox`) would name another mail on the new one. An agent inbox's connection is its
 * landing mailbox's (`mailbox_seen`). Whether it was kept.
 */
export async function rememberDraft(db: D1Database, draft: DraftRow, authRevision: string): Promise<boolean> {
	const kept = await db
		.prepare(
			`INSERT OR REPLACE INTO draft (mailbox_id, email_id, user_id, client_id, reply_to, created_at)
			 SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM mailbox_seen WHERE id = ?1 AND auth_revision = ?7) RETURNING mailbox_id`,
		)
		.bind(draft.mailboxId, draft.emailId, draft.userId, draft.clientId, draft.replyTo, draft.createdAt, authRevision)
		.first();
	return kept !== null;
}

export async function draftOf(db: D1Database, mailboxId: string, emailId: string, clientId: string): Promise<DraftRow | null> {
	return db.prepare(`SELECT ${COLUMNS} FROM draft WHERE mailbox_id = ?1 AND email_id = ?2 AND client_id = ?3`).bind(mailboxId, emailId, clientId).first<DraftRow>();
}

export async function forgetDraft(db: D1Database, mailboxId: string, emailId: string): Promise<void> {
	await db.prepare("DELETE FROM draft WHERE mailbox_id = ?1 AND email_id = ?2").bind(mailboxId, emailId).run();
}
