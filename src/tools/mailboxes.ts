// list_mailboxes: the mailboxes granted to this agent and what each grant opens.
import * as z from "zod";
import { iso } from "../core/env.ts";
import { outreachLine } from "../grants/outreach-said.ts";
import { allows, LEVELS, SEND_PER_DAY, sendGate } from "../grants/rules.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import { type Counts, pathOf, type Shape } from "../mail/model.ts";
import { roomNow } from "../mail/outreach.ts";
import { MailServerError } from "../mail/server.ts";
import { withServer } from "../mailboxes/open.ts";
import { type Ctx, panelUrl, userTool } from "./kit.ts";
import { MAILBOX_STATES } from "./states.ts";

export const RECONNECT = "The person must connect this mailbox again in their Mailvalet panel.";
const UNREACHABLE = "The mail server did not answer. Try again later.";
const HIDDEN_ROLES = ["trash", "junk"];

const ADDRESSES = z.array(z.string());
/** A rule left out does not narrow: any sender, any recipient, any day. */
const SEES = z.strictObject({
	only_folders: z.array(z.string()).optional().describe("Left out: every folder but Trash and Junk"),
	only_from: ADDRESSES.optional(),
	only_to: ADDRESSES.optional(),
	last_days: z.number().optional(),
	sign_in_mail: z.boolean(),
});
const SENDS = z.strictObject({
	mode: z.enum(["immediate", "ask_first"]),
	as: ADDRESSES,
	only_to: ADDRESSES.optional(),
	reply_only: z.boolean(),
	per_day: z.number(),
	outreach: z.string().optional().describe("Limits on mail to people who did not write first"),
});
/** Left out when rules narrow the mail this agent sees (`seesWholeFolders`). */
const COUNT = z.number().optional();
const FOLDER = z.strictObject({ name: z.string(), role: z.string().optional(), unread: COUNT, total: COUNT });
const MAILBOX = z.strictObject({
	mailbox: z.string(),
	address: z.string(),
	access: z.enum(LEVELS),
	state: z.enum(MAILBOX_STATES),
	expires_at: z.string().optional(),
	sees: SEES.optional().describe("Left out: no mail text, only get_code"),
	sends: SENDS.optional(),
	folders: z.array(FOLDER).optional(),
	note: z.string().optional(),
	open_this: z.string().optional(),
});

/**
 * Whether no rule narrows the mail of the folders the grant opens. A folder's counts are the mail server's, of all its mail:
 * under a sender, recipient or day rule they would tell how much mail the agent may not see.
 * An agent inbox's folder also holds mail without the gate's stamp, so it is never counted.
 */
const seesWholeFolders = (box: GrantedMailbox): boolean =>
	!box.viaId && box.rules.from === undefined && box.rules.to === undefined && box.rules.days === undefined;

function sends(box: GrantedMailbox, mail: Shape, room: number | null): z.infer<typeof SENDS> | undefined {
	if (!allows(box.level, box.rules, "send")) return undefined;
	const send = box.rules.send ?? {};
	const own = mail.identities.map((identity) => identity.email);
	const outreach = outreachLine(box.outreach, send.outreachPerDay, room);
	return {
		mode: sendGate(box.level) === "run" ? "immediate" : "ask_first",
		as: send.from ? own.filter((address) => send.from?.includes(address)) : own,
		...(send.to ? { only_to: send.to } : {}),
		reply_only: send.replyOnly === true,
		per_day: send.perDay ?? SEND_PER_DAY,
		...(outreach ? { outreach } : {}),
	};
}

async function describe({ env, caller, now }: Ctx, box: GrantedMailbox): Promise<z.infer<typeof MAILBOX>> {
	const until = iso(box.expiresAt);
	const base = { mailbox: box.id, address: box.address, access: box.level, ...(until ? { expires_at: until } : {}) };
	if (box.error) return { ...base, state: "needs_reconnect", note: RECONNECT, open_this: panelUrl(env, "mailboxes") };
	const reads = allows(box.level, box.rules, "read");
	const counted = reads && seesWholeFolders(box) && box.rules.codes === true && !env.MAIL_FROM;
	const read = await withServer(env, box, async (server) => ({ mail: await server.shape(), counts: counted ? await server.counts() : ({} as Counts) })).catch((error: unknown) => {
		if (error instanceof MailServerError) return null;
		throw error;
	});
	if (!read) return { ...base, state: "unreachable", note: UNREACHABLE };
	const { mail, counts } = read;
	const sent = sends(box, mail, await roomNow(env.DB, box, caller.clientId, now));
	if (!reads) return { ...base, state: "ready", ...(sent ? { sends: sent } : {}) };
	const { rules } = box;
	const open = mail.folders.filter((folder) => (rules.folders ? rules.folders.includes(folder.id) : !HIDDEN_ROLES.includes(folder.role ?? "")));
	const names = open.map((folder) => pathOf(mail.folders, folder));
	return {
		...base,
		state: "ready",
		sees: {
			...(rules.folders ? { only_folders: names } : {}),
			...(rules.from ? { only_from: rules.from } : {}),
			...(rules.to ? { only_to: rules.to } : {}),
			...(rules.days === undefined ? {} : { last_days: rules.days }),
			sign_in_mail: rules.codes === true,
		},
		...(sent ? { sends: sent } : {}),
		folders: open.map((folder, index) => ({ name: names[index] as string, ...(folder.role ? { role: folder.role } : {}), ...(counted ? { unread: counts[folder.id]?.unread ?? 0, total: counts[folder.id]?.total ?? 0 } : {}) })),
	};
}

export const listMailboxes = userTool({
	name: "list_mailboxes",
	title: "List mailboxes",
	description: "The mailboxes this agent may use: its access in each, what it may see and send there, and the folders.",
	need: "list",
	access: "read",
	destructive: false,
	openWorld: false,
	input: {},
	output: { mailboxes: z.array(MAILBOX) },
	run: async (ctx) => ({ mailboxes: await Promise.all(ctx.granted.map((box) => describe(ctx, box))) }),
});
