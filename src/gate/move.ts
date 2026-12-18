// Moving an agent inbox to another of the person's connected mailboxes. Its folder is found or made on the new landing mailbox
// first; then one batch points the inbox there and clears what named the old server's mail, as connecting a mailbox to another
// login does (src/mailboxes/store.ts): event cursors, the drafts record, waiting sends (declined) and file links (a new grant
// revision). Mail already written stays in the old folder: it is the person's.
import type { Env } from "../core/env.ts";
import { MailServerError } from "../mail/server.ts";
import { withServer } from "../mailboxes/open.ts";
import { type Mailbox, mailboxColumns } from "../mailboxes/store.ts";
import { folderNameOf } from "./address.ts";

const MOVED = "The agent inbox moved to another mailbox, so this draft is no longer sent from it.";
const REVISION_BYTES = 12;

export async function moveInbox(env: Env, userId: string, id: string, landingId: string, now: number): Promise<"changed" | "not_found" | "no_landing" | MailServerError> {
	const db = env.DB;
	const inbox = await db.prepare("SELECT address, via_id AS viaId FROM mailbox WHERE id = ?1 AND user_id = ?2 AND via_id IS NOT NULL").bind(id, userId).first<{ address: string; viaId: string }>();
	if (!inbox) return "not_found";
	if (inbox.viaId === landingId) return "changed";
	const landing = await db.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.id = ?1 AND m.user_id = ?2 AND m.via_id IS NULL`).bind(landingId, userId).first<Mailbox>();
	if (!landing || landing.error) return "no_landing";
	const name = folderNameOf(inbox.address, id);
	let folderId: string;
	try {
		folderId = await withServer(env, landing, async (server) => (await server.shape()).folders.find((folder) => folder.name === name)?.id ?? (await server.makeFolder(name)));
	} catch (error) {
		if (error instanceof MailServerError) return error;
		throw error;
	}
	// Each step after the move runs only where the move happened: the inbox points at the new landing mailbox and folder.
	const moved = "EXISTS (SELECT 1 FROM mailbox WHERE id = ?1 AND via_id = ?2 AND folder_id = ?3)";
	const [kept] = await db.batch<{ id: string }>([
		db.prepare("UPDATE mailbox SET via_id = ?2, folder_id = ?3 WHERE id = ?1 AND user_id = ?4 AND via_id = ?5 RETURNING id").bind(id, landing.id, folderId, userId, inbox.viaId),
		db.prepare(`UPDATE "grant" SET revision = lower(hex(randomblob(${REVISION_BYTES}))) WHERE mailbox_id = ?1 AND ${moved}`).bind(id, landing.id, folderId),
		db.prepare(`DELETE FROM watch WHERE mailbox_id = ?1 AND ${moved}`).bind(id, landing.id, folderId),
		db.prepare(`DELETE FROM draft WHERE mailbox_id = ?1 AND ${moved}`).bind(id, landing.id, folderId),
		db.prepare(`UPDATE ask SET state = 'declined', reason = ?4, decided_at = ?5 WHERE mailbox_id = ?1 AND state = 'waiting' AND ${moved}`).bind(id, landing.id, folderId, MOVED, now),
	]);
	return kept?.results[0] ? "changed" : "not_found";
}
