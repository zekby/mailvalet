// The person's own HTTPS webhook, told what Mailvalet tells by mail: a send waiting, a mailbox to connect again, a domain that
// lapsed, and a test. Each post is signed with Standard Webhooks and names its kind, its time and ids of the person's own things
// only: never mail text, a subject or an address. It goes only to an https host by public name, follows no redirect and waits
// POST_MS at most. It goes beside Telegram and mail, not in place of them.
import { Webhook } from "standardwebhooks";
import { randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { domainName } from "../domains/names.ts";
import { mayTry } from "../guards/attempts.ts";
import { type Hook, hookOf } from "./settings.ts";

/** What a post tells, besides its kind: ids only. */
export type Notice = { kind: "ask_waiting"; ask: string; agent: string; mailbox: string } | { kind: "mailbox_reconnect"; mailbox: string } | { kind: "domain_lapsed"; domain: string } | { kind: "test" };
export type NoticeKind = Notice["kind"];

export const URL_MAX = 2000;
const POST_MS = 10_000;
/** Posts one person's webhook gets an hour, all kinds together. */
const POSTS_AN_HOUR = 60;
const ID_BYTES = 16;
const PAGE_OF: Record<NoticeKind, string> = { ask_waiting: "approvals", mailbox_reconnect: "mailboxes", domain_lapsed: "mailboxes", test: "settings" };

/** A webhook address the person may set: https, a public host by name, the usual port, no login in it. Null for anything else. */
export function hookUrl(text: string): string | null {
	const url = URL.parse(text.trim());
	if (!url || url.protocol !== "https:" || url.username || url.password || url.port !== "" || url.href.length > URL_MAX) return null;
	return domainName(url.hostname) ? url.href : null;
}

export type Posted = { status: number } | { error: "unreachable" };

/** The body of one notice: `type`, `timestamp` and `data`, as Standard Webhooks lays it out. */
export function bodyOf(env: Pick<Env, "PUBLIC_URL">, notice: Notice, at: Date): string {
	const { kind, ...ids } = notice;
	return JSON.stringify({ type: kind, timestamp: at.toISOString(), data: { ...ids, panel: `${env.PUBLIC_URL}/panel/${PAGE_OF[kind]}` } });
}

/** Posts one signed notice; the status it was answered with (a redirect is one, never followed), or unreachable. */
export async function postNotice(env: Pick<Env, "PUBLIC_URL">, hook: Hook, notice: Notice): Promise<Posted> {
	const id = `msg_${randomId(ID_BYTES)}`;
	const at = new Date(Math.floor(Date.now() / 1000) * 1000);
	const body = bodyOf(env, notice, at);
	const headers = { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(at.getTime() / 1000), "webhook-signature": new Webhook(hook.secret).sign(id, at, body) };
	try {
		const answer = await fetch(hook.url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(POST_MS) });
		await answer.body?.cancel();
		return { status: answer.status };
	} catch {
		return { error: "unreachable" };
	}
}

/** Tells the person's webhook, when they set one, within the hour's count. Never throws: a failure of ours is logged by kind only. */
export async function tellHook(env: Env, userId: string, notice: Notice, now: number): Promise<void> {
	try {
		const hook = await hookOf(env, userId);
		if (!hook || !(await mayTry(env.DB, `notify-hook:${userId}`, POSTS_AN_HOUR, now))) return;
		// What the person's own server answers is theirs to watch: Telegram and mail still go.
		await postNotice(env, hook, notice);
	} catch (error) {
		logFailure("notify_hook_failed", error, { kind: notice.kind });
	}
}
