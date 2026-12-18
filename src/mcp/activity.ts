// The record of every tool call an agent makes: which agent, which mailbox, which tool, how it ended, when. Mail ids and counts
// only; no subject, address or body is ever written here.
import { DAY_SECONDS } from "../core/env.ts";
import type { Shield, ShieldKind } from "../core/shield.ts";

export const OUTCOMES = ["done", "refused", "failed", "asked"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const ACTIVITY_DAYS = 30;
const NOTE_MAX = 300;
const IDS_MAX = 50;

/**
 * What a call touched, for the record: mail ids and a count. `sent`: a mail left the mailbox. `refused`: how many of its recipients
 * the mail server would not take. Of a manager's call (src/manage/): the `agent` it was about, by id, and the `access` it left it with.
 * `shield`: what the call kept from the agent, by kind (src/core/shield.ts).
 */
export type Detail = { mails?: string[]; count?: number; draft?: string; sent?: boolean; refused?: number; agent?: string; access?: string; shield?: Shield };

/** The detail with the call's shield counts, when it met any. */
export const shielded = (detail: Detail | null, shield: Shield | undefined): Detail | null => (shield ? { ...detail, shield } : detail);

export type Call = { userId: string; clientId: string; mailboxId: string | null; tool: string; outcome: Outcome; note: string | null; detail: Detail | null; at: number; ms: number | null };

const trimmed = (detail: Detail | null): string | null => (detail ? JSON.stringify({ ...detail, ...(detail.mails ? { mails: detail.mails.slice(0, IDS_MAX) } : {}) }) : null);

/** Writes the call. Rows past ACTIVITY_DAYS leave in the daily sweep (src/guards/sweep.ts). */
export async function rememberCall(db: D1Database, call: Call): Promise<void> {
	await db
		.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, note, detail, at, ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
		.bind(call.userId, call.clientId, call.mailboxId, call.tool, call.outcome, call.note?.slice(0, NOTE_MAX) ?? null, trimmed(call.detail), call.at, call.ms)
		.run();
}

/** A call that made a mail leave a mailbox, as SQL over `activity`. */
export const SENT = "tool = 'send_mail' AND outcome = 'done' AND json_extract(detail, '$.sent') = 1";

/** Mails this agent sent from this mailbox in the last 24 hours: what a grant's `perDay` counts. */
export async function sentLastDay(db: D1Database, userId: string, clientId: string, mailboxId: string, now: number): Promise<number> {
	const n = await db
		.prepare(`SELECT count(*) AS n FROM activity WHERE user_id = ?1 AND client_id = ?2 AND mailbox_id = ?3 AND ${SENT} AND at > ?4`)
		.bind(userId, clientId, mailboxId, now - DAY_SECONDS)
		.first<number>("n");
	return n ?? 0;
}

export type ActivityRow = { id: number; clientId: string; mailboxId: string | null; tool: string; outcome: Outcome; note: string | null; detail: Detail | null; at: number; ms: number | null };

export const ACTIVITY_PAGE = 100;

/** A tool's or an event's name is no longer than this. */
export const TOOL_MAX = 60;

/** Narrows the list to one agent, one mailbox, one tool, one outcome, calls that met one shield kind; each is optional. */
export type ActivityFilter = { clientId?: string; mailboxId?: string; tool?: string; outcome?: Outcome; shield?: ShieldKind };

/** A call that met the shield kind bound at `?n`, as SQL over `activity`; every call when it is null. */
export const shieldIs = (n: number): string => `(?${n} IS NULL OR json_extract(detail, '$.shield.' || ?${n}) IS NOT NULL)`;

/** The person's newest calls, before row `before` when given: a page of them, or the `limit` newest. */
export async function activityOf(db: D1Database, userId: string, before: number | null, only: ActivityFilter = {}, limit = ACTIVITY_PAGE): Promise<ActivityRow[]> {
	const { results } = await db
		.prepare(
			`SELECT id, client_id AS clientId, mailbox_id AS mailboxId, tool, outcome, note, detail, at, ms FROM activity
			 WHERE user_id = ?1 AND (?2 IS NULL OR id < ?2) AND (?4 IS NULL OR client_id = ?4) AND (?5 IS NULL OR mailbox_id = ?5) AND (?6 IS NULL OR outcome = ?6) AND (?7 IS NULL OR tool = ?7) AND ${shieldIs(8)}
			 ORDER BY id DESC LIMIT ?3`,
		)
		.bind(userId, before, limit, only.clientId ?? null, only.mailboxId ?? null, only.outcome ?? null, only.tool ?? null, only.shield ?? null)
		.all<Omit<ActivityRow, "detail"> & { detail: string | null }>();
	return results.map((row) => ({ ...row, detail: row.detail ? (JSON.parse(row.detail) as Detail) : null }));
}
