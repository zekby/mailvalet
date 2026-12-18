// Tells the person by email that a send waits for their yes. The notice names the agent and the mailbox, never the mail.
import { mayTry } from "../guards/attempts.ts";
import type { Env } from "../core/env.ts";
import { later } from "../core/later.ts";
import { logFailure } from "../core/logs.ts";
import { mailOn, notice, smtp, type Transport } from "../mail/send.ts";

/** Notices one person gets an hour; more asks wait in the panel without another mail. */
const NOTICES_AN_HOUR = 3;

export async function noticeAsk(env: Env, userId: string, clientId: string, mailbox: string, now: number, send: Transport | null = mailOn(env) ? smtp(env) : null): Promise<void> {
	if (!send || !(await mayTry(env.DB, `ask-notice:${userId}`, NOTICES_AN_HOUR, now))) return;
	const row = await env.DB.prepare(`SELECT u.email, (SELECT name FROM oauthClient WHERE "clientId" = ?2) AS agent FROM "user" u WHERE u.id = ?1`).bind(userId, clientId).first<{ email: string; agent: string | null }>();
	if (!row) return;
	const mail = notice(row.email, "An agent asks to send a mail", [
		`${row.agent ?? "An agent"} wrote a mail from ${mailbox} and asks to send it.`,
		`Read it and say yes or no: ${env.PUBLIC_URL}/panel/approvals`,
		"Nothing is sent until you say yes.",
	]);
	await later(send(mail).catch((error: unknown) => logFailure("ask_notice_failed", error)));
}
