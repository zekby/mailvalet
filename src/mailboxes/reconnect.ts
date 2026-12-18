// A mailbox whose mail server stopped taking its password or sign-in, found out while an agent or the watcher worked: it is marked, so every
// call stops there at once, and the person is told, since no agent works in it until they connect it again: in their Telegram chat
// when it takes the alert (src/telegram/alerts.ts), by email otherwise when their mail switch is on, and at their signed webhook
// when set (src/notifications/hook.ts). The panel marks without telling: there the person is
// looking at it. An agent inbox's login is its landing mailbox's: that one is marked, and named, since the person connects that one again.
import { mayTry } from "../guards/attempts.ts";
import type { Env } from "../core/env.ts";
import { later } from "../core/later.ts";
import { logFailure } from "../core/logs.ts";
import { mailOn, notice, smtp, type Transport } from "../mail/send.ts";
import { tellHook } from "../notifications/hook.ts";
import { mailWanted } from "../notifications/settings.ts";
import { alertReconnect } from "../telegram/alerts.ts";
import { markMailbox, type Refused } from "./store.ts";

/** Emails one person gets an hour, for all their mailboxes together. */
const NOTICES_AN_HOUR = 3;

type Owner = { userId: string; email: string; address: string };

async function mailReconnect(env: Env, row: Owner, now: number, send: Transport): Promise<void> {
	if (!(await mayTry(env.DB, `reconnect-notice:${row.userId}`, NOTICES_AN_HOUR, now))) return;
	const mail = notice(row.email, "A mailbox needs connecting again", [
		`The mail server of ${row.address} no longer takes the app password or sign-in Mailvalet has for it.`,
		`Your agents cannot use this mailbox until you connect it again: ${env.PUBLIC_URL}/panel/mailboxes`,
	]);
	await send(mail);
}

async function tell(env: Env, box: Refused, now: number, send: Transport | null): Promise<void> {
	const row = await env.DB.prepare(`SELECT u.id AS userId, u.email, m.address FROM mailbox m JOIN "user" u ON u.id = m.user_id WHERE m.id = ?1`).bind(box.serverId).first<Owner>();
	if (!row) return;
	await tellHook(env, row.userId, { kind: "mailbox_reconnect", mailbox: box.serverId }, now);
	if (await alertReconnect(env, row.userId, row.address, now)) return;
	if (send && (await mailWanted(env.DB, row.userId, "reconnect"))) await mailReconnect(env, row, now, send);
}

export async function needsReconnect(env: Env, box: Refused, now: number, send: Transport | null = mailOn(env) ? smtp(env) : null): Promise<void> {
	// Only the call that finds it out tells: every later one meets the mark.
	if (!(await markMailbox(env.DB, box))) return;
	await later(tell(env, box, now, send).catch((error: unknown) => logFailure("reconnect_notice_failed", error)));
}
