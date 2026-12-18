// What a grant lets an agent see of a mailbox: the server-side filter every search carries, and the check every mail passes again
// after it is read. The filter only narrows the search; the check is what decides.
import { DAY_SECONDS } from "../core/env.ts";
import type { ShieldKind, Taken, Tally } from "../core/shield.ts";
import { outOfView, type Rules, type Seen } from "../grants/rules.ts";
import { addressesOf, type Condition, type Filter, type Folder, type MailFull, type MailHead, pathOf, type Shape } from "../mail/model.ts";
import { lineOf } from "../text/clean.ts";
import { isSecurityMail } from "../text/codes.ts";
import { Limit } from "./kit.ts";

const HIDDEN_ROLES = ["trash", "junk"];

export const hiddenFolderIds = (folders: readonly Folder[]): string[] => folders.filter((folder) => HIDDEN_ROLES.includes(folder.role ?? "")).map((folder) => folder.id);

/** A sender rule needs the mail's headers: only they say whether the server checked the sender. */
export const needsHeaders = (rules: Rules): boolean => rules.from !== undefined;

const any = (conditions: Filter[]): Filter => (conditions.length === 1 ? (conditions[0] as Filter) : { operator: "OR", conditions });
const all = (conditions: Filter[]): Filter | null => (conditions.length === 0 ? null : conditions.length === 1 ? (conditions[0] as Filter) : { operator: "AND", conditions });
/** The text an address condition looks for: the domain for `*@domain`, else the address. */
const textOf = (pattern: string): string => (pattern.startsWith("*@") ? pattern.slice(1) : pattern);

/** The search filter of the rules, joined with what the agent asked for. */
export function viewFilter(rules: Rules, folders: readonly Folder[], now: number, asked: Filter[] = []): Filter | null {
	const conditions: Filter[] = [];
	const hidden = hiddenFolderIds(folders);
	if (rules.folders) conditions.push(any(rules.folders.map((id) => ({ inMailbox: id }))));
	else if (hidden.length > 0) conditions.push({ inMailboxOtherThan: hidden });
	if (rules.from) conditions.push(any(rules.from.map((pattern) => ({ from: textOf(pattern) }))));
	if (rules.to) conditions.push(any(rules.to.flatMap((pattern): Condition[] => [{ to: textOf(pattern) }, { cc: textOf(pattern) }])));
	if (rules.days !== undefined) conditions.push({ after: new Date((now - rules.days * DAY_SECONDS) * 1000).toISOString() });
	return all([...conditions, ...asked]);
}

export function seenOf(mail: MailHead, folders: readonly Folder[]): Seen {
	const inFolders = Object.keys(mail.mailboxIds);
	const hidden = hiddenFolderIds(folders);
	const from = addressesOf(mail.from);
	return {
		folders: inFolders,
		from,
		to: addressesOf(mail.to, mail.cc),
		receivedAt: Math.floor(Date.parse(mail.receivedAt) / 1000),
		verified: mail.verified === true,
		hidden: inFolders.length > 0 && inFolders.every((id) => hidden.includes(id)),
		outside: mail.stamped === false,
	};
}

/**
 * Mailvalet's own mail (MAIL_FROM: sign-in codes, approval notices). No grant shows it to any tool: with Mailvalet's sign-in code an
 * agent could open the person's panel and widen its own grant. Anyone can put that address on a mail, which only hides it.
 */
export const fromMailvalet = (mail: MailHead, ownSender: string | undefined): boolean => ownSender !== undefined && addressesOf(mail.from).includes(ownSender.toLowerCase());

/**
 * Why the grant keeps this mail from every tool, get_code too; null when it shows it. A kind the record counts (src/core/shield.ts):
 * Mailvalet's own, a sender rule's From the mail server did not pass. `view`: outside the rules otherwise, which is the grant's
 * shape and not counted.
 */
export function keptWhy(rules: Rules, mail: MailHead, folders: readonly Folder[], now: number, ownSender: string | undefined): ShieldKind | "view" | null {
	const out = outOfView(rules, seenOf(mail, folders), now);
	if (out === "unverified") return "unverified";
	if (out) return "view";
	return fromMailvalet(mail, ownSender) ? "own" : null;
}

/** Why the grant keeps this mail from a reading tool; null when it shows it. Beyond `keptWhy`: sign-in mail the rules do not open. */
export function hiddenWhy(rules: Rules, mail: MailHead, folders: readonly Folder[], now: number, ownSender: string | undefined): ShieldKind | "view" | null {
	const kept = keptWhy(rules, mail, folders, now, ownSender);
	if (kept !== null) return kept;
	return rules.codes === true || !isSecurityMail(mail.subject ?? "", mail.preview, mail.otpToken) ? null : "codes";
}

/** Whether the grant shows this mail to a reading tool: inside the rules, not Mailvalet's own, and not sign-in mail unless the rules open it. */
export const readable = (rules: Rules, mail: MailHead, folders: readonly Folder[], now: number, ownSender: string | undefined): boolean =>
	hiddenWhy(rules, mail, folders, now, ownSender) === null;

/** Counts a mail kept from the agent, when it was kept for a reason the record counts. */
export function withheld(tally: Tally, why: ShieldKind | "view" | null, mailId: string): void {
	if (why !== null && why !== "view") tally.add(why, mailId);
}

/** The folder a name, path, role or id means. No match refuses and names the folders the agent may use. */
export function folderNamed(shape: Shape, rules: Rules, asked: string): Folder {
	const want = asked.trim().toLowerCase();
	const open = shape.folders.filter((folder) => !rules.folders || rules.folders.includes(folder.id));
	const found =
		open.find((folder) => folder.id === asked) ??
		open.find((folder) => pathOf(shape.folders, folder).toLowerCase() === want) ??
		open.find((folder) => folder.role === want) ??
		open.find((folder) => folder.name.toLowerCase() === want);
	if (found) return found;
	const closed = shape.folders.some((folder) => !open.includes(folder) && (folder.id === asked || pathOf(shape.folders, folder).toLowerCase() === want || folder.role === want || folder.name.toLowerCase() === want));
	throw new Limit("No such folder for this agent.", `Asked for "${asked}". Its folders: ${open.map((folder) => pathOf(shape.folders, folder)).join(", ")}.`, closed ? "folder" : null);
}

/** The name of the folder a mail is shown in: the first one the agent may see. */
export function folderNameOf(mail: MailHead, shape: Shape, rules: Rules): string | null {
	const id = Object.keys(mail.mailboxIds).find((one) => !rules.folders || rules.folders.includes(one));
	const folder = shape.folders.find((one) => one.id === id);
	return folder ? pathOf(shape.folders, folder) : null;
}

/** Who a mail is from, as one line: the name is the sender's own words. */
export function personOf(address: { name: string | null; email: string } | undefined, taken?: Taken): string | undefined {
	if (!address) return undefined;
	const name = lineOf(address.name ?? "", taken);
	const email = lineOf(address.email, taken);
	return name ? `${name} <${email}>` : email;
}

/** Addresses as an answer tells them. A sender wrote them too, so each is one clean line. */
export const addressesShown = (list: readonly { email: string }[] | null | undefined, taken?: Taken): string[] => (list ?? []).map((one) => lineOf(one.email, taken));

/** The names of a mail's attached files, as read_mail lists them and get_attachment takes them. A file without a name is `file N`. */
export const fileNames = (mail: MailFull, taken?: Taken): string[] => mail.attachments.map((file, index) => lineOf(file.name ?? "", taken) || `file ${index + 1}`);
