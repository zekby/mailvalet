// The person's connected mailboxes, for a manager: which there are, and the folders and addresses of one, for writing rules.
// The mail server is asked for folder names only, never for mail.
import * as z from "zod";
import type { Env } from "../core/env.ts";
import { OUTREACH, outreachOf } from "../grants/outreach.ts";
import { pathOf } from "../mail/model.ts";
import { MailServerError } from "../mail/server.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { withServer } from "../mailboxes/open.ts";
import { type Mailbox, mailboxColumns } from "../mailboxes/store.ts";
import { Limit } from "../tools/kit.ts";
import { MAILBOX_STATES } from "../tools/states.ts";
import { MAILBOX, manageTool, named } from "./kit.ts";

export const NO_MAILBOX = "No such mailbox. list_connected_mailboxes lists the person's mailboxes.";

export const TWO_NAMED = "More than one of the person's mailboxes has that address, such as a connected mailbox and an agent inbox. Name the one meant by its id from list_connected_mailboxes.";

/**
 * The person's mailbox a manager names, by its id or its address. An address two mailboxes share names neither: a manager's word
 * never picks one of them by chance.
 */
export async function mailboxNamed(db: D1Database, userId: string, asked: string): Promise<Mailbox | null> {
	const { results } = await db
		.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.user_id = ?1 AND (m.id = ?2 OR lower(m.address) = lower(?2)) ORDER BY m.id = ?2 DESC, m.id LIMIT 3`)
		.bind(userId, asked.trim())
		.all<Mailbox>();
	const [first, second] = results;
	if (!first || first.id === asked.trim() || !second) return first ?? null;
	throw new Limit(TWO_NAMED);
}

const FOLDER = z.strictObject({ folder: z.string().describe("The id a `folders` rule takes"), name: z.string(), role: z.string().optional() });
const ROW = z.strictObject({
	mailbox: z.string(),
	address: z.string(),
	state: z.enum(MAILBOX_STATES),
	agents: z.number().describe("Agents with access to it now"),
	outreach: OUTREACH.optional().describe("The person's limits on mail to people who did not write first, for all its agents together. Changed only in the panel"),
	folders: z.array(FOLDER).optional(),
	sends_as: z.array(z.string()).optional().describe("The addresses a `send.from` rule chooses from"),
	note: z.string().optional(),
});
type Row = z.infer<typeof ROW>;

/** The folders and addresses of one mailbox, read from its mail server now. */
async function shapeOf(env: Env, box: Mailbox, now: number): Promise<Partial<Row>> {
	try {
		const mail = await withServer(env, box, (server) => server.shape());
		return {
			folders: mail.folders.map((folder) => ({ folder: folder.id, name: named(pathOf(mail.folders, folder)), ...(folder.role ? { role: folder.role } : {}) })),
			sends_as: mail.identities.map((identity) => named(identity.email)),
		};
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault !== "refused") return { state: "unreachable", note: "The mail server did not answer. Try again later." };
		await needsReconnect(env, box, now);
		return { state: "needs_reconnect" };
	}
}

export const listConnectedMailboxes = manageTool({
	name: "list_connected_mailboxes",
	title: "List connected mailboxes",
	description: "The mailboxes the person connected. With `mailbox`, that one with its folders and the addresses it sends as, for set_access rules.",
	kind: "look",
	input: { mailbox: MAILBOX.optional() },
	output: { mailboxes: z.array(ROW) },
	run: async ({ env, manager, now }, { mailbox }) => {
		const { results } = await env.DB.prepare(
			`SELECT ${mailboxColumns("m")}, (SELECT outreach FROM mailbox WHERE id = m.id) AS outreachStored, (SELECT count(*) FROM "grant" g WHERE g.user_id = ?1 AND g.mailbox_id = m.id AND (g.expires_at IS NULL OR g.expires_at > ?2)) AS agents
			 FROM mailbox_seen m WHERE m.user_id = ?1 AND (?3 IS NULL OR m.id = ?3 OR lower(m.address) = lower(?3)) ORDER BY m.address COLLATE NOCASE, m.id`,
		)
			.bind(manager.userId, now, mailbox?.trim() ?? null)
			.all<Mailbox & { agents: number; outreachStored: string }>();
		const mailboxes = await Promise.all(
			results.map(async (box): Promise<Row> => {
				const outreach = outreachOf(box.outreachStored);
				const limited = outreach && Object.keys(outreach).length > 0;
				const row: Row = { mailbox: box.id, address: named(box.address), state: box.error ? "needs_reconnect" : "ready", agents: box.agents, ...(limited ? { outreach } : {}) };
				return mailbox === undefined || box.error ? row : { ...row, ...(await shapeOf(env, box, now)) };
			}),
		);
		return { mailboxes };
	},
});
