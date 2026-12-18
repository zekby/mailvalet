// The person's notice switches and signed webhook (`notify_setting` in migrations/0006_panel_controls.sql). A mail switch is on
// until turned off. The webhook's address and secret are sealed together to the person's id with TOKEN_KEY; the secret is told
// once, when it is made, and the panel shows the host only after.
import { base64 } from "@better-auth/utils/base64";
import { open, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";

/** What a mail switch turns on or off: sends waiting, mailboxes to connect again, domains that lapsed. */
export const MAIL_KINDS = ["asks", "reconnect", "domains"] as const;
export type MailKind = (typeof MAIL_KINDS)[number];
export type MailSwitches = Record<MailKind, boolean>;
export type Hook = { url: string; secret: string };

const SECRET_BYTES = 32;
const contextOf = (userId: string): string => `notify:${userId}`;

export async function mailSwitches(db: D1Database, userId: string): Promise<MailSwitches> {
	const row = await db.prepare("SELECT mail_asks AS asks, mail_reconnect AS reconnect, mail_domains AS domains FROM notify_setting WHERE user_id = ?1").bind(userId).first<Record<MailKind, number>>();
	return { asks: row?.asks !== 0, reconnect: row?.reconnect !== 0, domains: row?.domains !== 0 };
}

/** Whether the person takes this kind of notice by mail. */
export const mailWanted = async (db: D1Database, userId: string, kind: MailKind): Promise<boolean> => (await mailSwitches(db, userId))[kind];

/** Changes the switches given and keeps the others. */
export async function setMailSwitches(db: D1Database, userId: string, to: Partial<MailSwitches>): Promise<void> {
	const flag = (kind: MailKind): number | null => (to[kind] === undefined ? null : Number(to[kind]));
	await db
		.prepare(
			`INSERT INTO notify_setting (user_id, mail_asks, mail_reconnect, mail_domains) VALUES (?1, coalesce(?2, 1), coalesce(?3, 1), coalesce(?4, 1))
			 ON CONFLICT (user_id) DO UPDATE SET mail_asks = coalesce(?2, mail_asks), mail_reconnect = coalesce(?3, mail_reconnect), mail_domains = coalesce(?4, mail_domains)`,
		)
		.bind(userId, flag("asks"), flag("reconnect"), flag("domains"))
		.run();
}

/** A new signing secret in the Standard Webhooks form. */
export const newSecret = (): string => `whsec_${base64.encode(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)))}`;

/** Sets the webhook with a new secret, in place of any before; the secret, told this once. */
export async function setHook(env: Env, userId: string, url: string, now: number): Promise<string> {
	const secret = newSecret();
	const sealed = await seal(await tokenKey(env.TOKEN_KEY), JSON.stringify({ url, secret } satisfies Hook), contextOf(userId));
	await env.DB.prepare("INSERT INTO notify_setting (user_id, hook_enc, hook_at) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET hook_enc = ?2, hook_at = ?3").bind(userId, sealed, now).run();
	return secret;
}

/** Whether there was a webhook to take away. */
export async function dropHook(db: D1Database, userId: string): Promise<boolean> {
	return (await db.prepare("UPDATE notify_setting SET hook_enc = NULL, hook_at = NULL WHERE user_id = ?1 AND hook_enc IS NOT NULL RETURNING user_id").bind(userId).first()) !== null;
}

/** The person's webhook, opened for one post or for its host, and when it was set; null when none is. */
export async function hookOf(env: Env, userId: string): Promise<(Hook & { since: number }) | null> {
	const row = await env.DB.prepare("SELECT hook_enc AS sealed, hook_at AS since FROM notify_setting WHERE user_id = ?1 AND hook_enc IS NOT NULL").bind(userId).first<{ sealed: string; since: number }>();
	if (!row) return null;
	const hook = JSON.parse(await open(await tokenKey(env.TOKEN_KEY), row.sealed, contextOf(userId))) as Hook;
	return { ...hook, since: row.since };
}
