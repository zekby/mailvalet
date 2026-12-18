// A live check of a mailbox the person asks for in the panel: sign in at its mail server now and read its folders and addresses.
// A login that works clears a reconnect mark; one the server refuses marks the mailbox, without telling: the person is looking at it.
import type { Env } from "../core/env.ts";
import { type Fault, MailServerError } from "../mail/server.ts";
import { markMailbox, withServer } from "./open.ts";
import type { Mailbox } from "./store.ts";

export type Checked = { folders: number; addresses: number } | { fault: Fault; said: string };

/** Clears the reconnect mark of the row whose login just worked, while it is still the connection that was checked. */
async function clearMark(db: D1Database, box: Mailbox): Promise<void> {
	await db.prepare("UPDATE mailbox SET error = NULL WHERE id = ?1 AND auth_revision = ?2 AND error IS NOT NULL").bind(box.serverId, box.authRevision).run();
}

export async function checkMailbox(env: Env, box: Mailbox): Promise<Checked> {
	try {
		const shape = await withServer(env, box, (server) => server.shape());
		await clearMark(env.DB, box);
		return { folders: shape.folders.length, addresses: shape.identities.length };
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault === "refused") await markMailbox(env.DB, box);
		return { fault: error.fault, said: error.whole };
	}
}
