// What a grant opens: its level, and the rules that narrow it. Pure: every tool call passes through here (ARCHITECTURE.md).
import * as z from "zod";
import { DAY_SECONDS } from "../core/env.ts";
import { Said } from "../core/said.ts";

/**
 * `codes`: only sign-in codes and confirm links. `read`: search and read. `draft`: also write drafts and sort mail; nothing leaves.
 * `ask`: also send, after the person's yes. `full`: also send, inside the send rules.
 */
export const LEVELS = ["codes", "read", "draft", "ask", "full"] as const;
export type Level = (typeof LEVELS)[number];

/** An address, or every address of one domain as `*@example.com`. */
const PATTERN = z
	.string()
	.trim()
	.toLowerCase()
	.max(254)
	.regex(/^(\*|[^\s@*]+)@[a-z0-9-]+(\.[a-z0-9-]+)+$/, "Give an address, or *@domain for a whole domain.");
export const PATTERNS = z.array(PATTERN).min(1).max(50);
const ADDRESSES = z.array(PATTERN.refine((p) => !p.startsWith("*"), "Give whole addresses here.")).min(1).max(50);

export const SEND_PER_DAY = 50;

export const RULES = z.strictObject({
	/** Folder ids the agent sees. Unset: every folder but Trash and Junk. */
	folders: z.array(z.string().min(1).max(200)).min(1).max(50).optional(),
	/** Only mail from these senders, and only when the mail server checked the sender (DMARC pass). */
	from: PATTERNS.optional(),
	/** Only mail written to these addresses (To or Cc). */
	to: PATTERNS.optional(),
	/** Only mail of the last days. */
	days: z.number().int().min(1).max(3650).optional(),
	/** Sign-in codes, password resets and security alerts are shown too. Unset: hidden. */
	codes: z.boolean().optional(),
	/** organize_mail may move mail to Trash. */
	trash: z.boolean().optional(),
	/** organize_mail may move mail to Junk. */
	junk: z.boolean().optional(),
	send: z
		.strictObject({
			/** Who the agent may write to. Unset: anyone. */
			to: PATTERNS.optional(),
			/** Only answers to mail it can read, to the people already in that mail. */
			replyOnly: z.boolean().optional(),
			/** Only answers, and only to the one sender of the mail answered when that sender passed DMARC: never its Reply-To or Cc. */
			senderOnly: z.boolean().optional(),
			/** The mailbox's addresses it may send as. Unset: all of them. */
			from: ADDRESSES.optional(),
			perDay: z.number().int().min(1).max(500).optional(),
			/** People it may reach by outreach in 24 hours, inside the mailbox's own limits (outreach.ts). 0: no outreach. */
			outreachPerDay: z.number().int().min(0).max(500).optional(),
		})
		.optional(),
});
export type Rules = z.infer<typeof RULES>;

export type Need = "list" | "codes" | "read" | "draft" | "organize" | "send";

const OPENS: Record<Level, readonly Need[]> = {
	codes: ["list", "codes"],
	read: ["list", "read"],
	draft: ["list", "read", "draft", "organize"],
	ask: ["list", "read", "draft", "organize", "send"],
	full: ["list", "read", "draft", "organize", "send"],
};

/** Whether a grant opens a kind of call. Codes open at level `codes`, or at a reading level whose rules say so. */
export function allows(level: Level, rules: Rules, need: Need): boolean {
	if (need === "codes") return level === "codes" || (rules.codes === true && OPENS[level].includes("read"));
	return OPENS[level].includes(need);
}

/** A send under `full` runs; under `ask` it waits for the person's yes. */
export const sendGate = (level: Level): "run" | "ask" => (level === "full" ? "run" : "ask");

/** A grant with an end time stops at it. */
export const live = (expiresAt: number | null, now: number): boolean => expiresAt === null || expiresAt > now;

export const normalize = (address: string): string => address.trim().toLowerCase();

/** Exact address, or exact domain for `*@domain`: a subdomain never matches. */
export function matches(patterns: readonly string[], address: string): boolean {
	const one = normalize(address);
	const at = one.lastIndexOf("@");
	if (at < 1) return false;
	const domain = one.slice(at + 1);
	return patterns.some((pattern) => (pattern.startsWith("*@") ? pattern.slice(2) === domain : pattern === one));
}

/**
 * What the gate reads of one mail. `verified`: the mail server passed the sender's DMARC. `hidden`: it is only in Trash or Junk.
 * `outside`: it sits in an agent inbox's folder without the inbox's stamp, so it is not the inbox's mail (src/gate/stamp.ts).
 */
export type Seen = { folders: readonly string[]; from: readonly string[]; to: readonly string[]; receivedAt: number; verified: boolean; hidden: boolean; outside?: boolean };

/**
 * Why the rules keep this mail from the agent; null when they let it see the mail. `outside`: not the agent inbox's own mail.
 * `unverified`: the From fits a sender rule, but the mail server did not pass it.
 */
export type OutOfView = "outside" | "folder" | "from" | "unverified" | "to" | "days";

/** A sender rule counts only a verified sender: a forged From opens nothing. */
export function outOfView(rules: Rules, mail: Seen, now: number): OutOfView | null {
	if (mail.outside) return "outside";
	if (rules.folders ? !mail.folders.some((id) => rules.folders?.includes(id)) : mail.hidden) return "folder";
	if (rules.from && !mail.from.some((address) => matches(rules.from ?? [], address))) return "from";
	if (rules.from && !mail.verified) return "unverified";
	if (rules.to && !mail.to.some((address) => matches(rules.to ?? [], address))) return "to";
	if (rules.days !== undefined && mail.receivedAt < now - rules.days * DAY_SECONDS) return "days";
	return null;
}

/** The mail a draft answers: its people, and whether someone else wrote it (`received`), not the mailbox itself. */
export type Answers = { people: readonly string[]; received: boolean };
/** What a draft would send. `answered`: null when it answers no mail the agent can read. */
export type Outgoing = { from: string; recipients: readonly string[]; answered: Answers | null };

export const PANEL = "The person can change this in their Mailvalet panel.";

/** Why this send may not go, in words for the agent; null when it may. Addresses go in the part nothing keeps (src/core/said.ts). */
export function sendRefusal(rules: Rules, out: Outgoing, identities: readonly string[], sentToday: number): Said | null {
	const send = rules.send ?? {};
	const from = normalize(out.from);
	const recipients = out.recipients.map(normalize);
	if (recipients.length === 0) return new Said("The draft has no recipient. Write it again with draft_mail and `to`.");
	if (!identities.map(normalize).includes(from)) return new Said("The draft's From is not an address of this mailbox. list_mailboxes names the addresses it sends as.");
	if (send.from && !send.from.includes(from)) return new Said(`This agent may not send as the draft's From. ${PANEL}`, `It may send only as ${send.from.join(", ")}.`, "send_from");
	if (send.replyOnly || send.senderOnly) {
		if (!out.answered && send.senderOnly) return new Said("From this address an agent may only answer a mail whose sender passed DMARC: write the draft with draft_mail and `reply_to`.", null, "send_reply");
		if (!out.answered) return new Said(`This agent may only answer mail it can read: write the draft with draft_mail and \`reply_to\`. ${PANEL}`, null, "send_reply");
		const people = out.answered.people.map(normalize);
		const outside = recipients.filter((address) => !people.includes(address));
		const only = send.senderOnly ? "the sender of the mail it answers." : `the people already in the mail. ${PANEL}`;
		if (outside.length > 0) return new Said(`This agent may only answer ${only}`, `Not in it: ${outside.join(", ")}.`, "send_reply");
	}
	if (send.to) {
		const outside = recipients.filter((address) => !matches(send.to ?? [], address));
		if (outside.length > 0) return new Said(`This agent may not write to every recipient of this draft. ${PANEL}`, `It may write only to ${send.to.join(", ")}. Not allowed: ${outside.join(", ")}.`, "send_to");
	}
	return sentToday >= sendsADay(rules) ? daySpent(rules) : null;
}

/** The mails a grant lets its agent send in 24 hours. */
export const sendsADay = (rules: Rules): number => rules.send?.perDay ?? SEND_PER_DAY;

/** What an agent hears once the day's sends are spent. */
export const daySpent = (rules: Rules): Said => new Said(`This agent has sent its ${sendsADay(rules)} mails for the last 24 hours. ${PANEL}`, null, "send_cap");

/**
 * Stored rules as the gate reads them. Null for text that does not fit the schema: such a grant opens nothing at all, no reading
 * and no sending, until the person saves it again. An empty object is a valid set of rules.
 */
export function rulesOf(json: string | null): Rules | null {
	try {
		if (!json) return null;
		const parsed = RULES.safeParse(JSON.parse(json));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}
