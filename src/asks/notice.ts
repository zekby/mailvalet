// Tells the person that a send waits for their yes, in one place: their Telegram chat when it takes the notice (src/telegram/),
// by email otherwise, when their mail switch is on. Their signed webhook, when set, is told beside (src/notifications/hook.ts).
// The notice names the agent and the mailbox, never the mail. It goes after the agent's answer.
import { mayTry } from "../guards/attempts.ts";
import type { Env } from "../core/env.ts";
import { later } from "../core/later.ts";
import { logFailure } from "../core/logs.ts";
import { mailOn, notice, smtp, type Transport } from "../mail/send.ts";
import { tellHook } from "../notifications/hook.ts";
import { mailWanted } from "../notifications/settings.ts";
import { tellAsk } from "../telegram/asks.ts";
import type { Ask } from "./store.ts";

/** Emails one person gets an hour; more asks wait in the panel without another mail. */
const NOTICES_AN_HOUR = 3;

async function mailAsk(env: Env, ask: Ask, mailbox: string, now: number, send: Transport): Promise<void> {
	if (!(await mayTry(env.DB, `ask-notice:${ask.userId}`, NOTICES_AN_HOUR, now))) return;
	const row = await env.DB.prepare(`SELECT u.email, (SELECT name FROM oauthClient WHERE "clientId" = ?2) AS agent FROM "user" u WHERE u.id = ?1`).bind(ask.userId, ask.clientId).first<{ email: string; agent: string | null }>();
	if (!row) return;
	const mail = notice(row.email, "An agent asks to send a mail", [
		`${row.agent ?? "An agent"} wrote a mail from ${mailbox} and asks to send it.`,
		`Read it and say yes or no: ${env.PUBLIC_URL}/panel/approvals`,
		"Nothing is sent until you say yes.",
	]);
	await send(mail);
}

export async function noticeAsk(env: Env, ask: Ask, mailbox: string, now: number, send: Transport | null = mailOn(env) ? smtp(env) : null): Promise<void> {
	const tell = async (): Promise<void> => {
		if (await tellAsk(env, ask, now)) return;
		if (send && (await mailWanted(env.DB, ask.userId, "asks"))) await mailAsk(env, ask, mailbox, now, send);
	};
	const hook = tellHook(env, ask.userId, { kind: "ask_waiting", ask: ask.id, agent: ask.clientId, mailbox: ask.mailboxId }, now);
	await later(Promise.all([hook, tell().catch((error: unknown) => logFailure("ask_notice_failed", error))]));
}
