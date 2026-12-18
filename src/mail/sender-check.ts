// A sender rule's check made by Mailvalet itself, for a mailbox whose server writes no Authentication-Results it can trust
// (`trustOf` empty, src/mail/verified.ts): Microsoft 365, Outlook.com and other servers. The mail is read whole from the mailbox's
// own server (`raw`) and its DKIM and DMARC checked over DNS over HTTPS (src/mail/dkim.ts). DMARC proves the From domain of the
// bytes; the one From address there must also be the one the server's parsed head names, so an IMAP ENVELOPE or a JMAP head that
// reads another From proves nothing.
//
// Bounded for one piece of work (`withServer`): at most CHECKS_MAX mails read whole, each at most CHECK_BYTES_MAX, a few at a time,
// and at most WORK_LOOKUPS_MAX DNS questions in all, each asked once. A mail met twice is checked once. Whatever is not checked to
// a pass is unverified, so a sender rule keeps it hidden.
import { type Answer, lookup, type RecordType } from "../core/dns.ts";
import type { Asker, Verdict } from "./dkim.ts";
import { addressesOf, type MailHead } from "./model.ts";
import { MailServerError, type MailServer } from "./server.ts";

/** The largest mail checked: past it, a sender rule keeps the mail hidden. */
export const CHECK_BYTES_MAX = 1_048_576;
/** Mails one piece of work reads whole to check: a Worker's call makes a bounded number of subrequests. */
export const CHECKS_MAX = 10;
/** DNS questions one piece of work asks in all, over every mail it checks. */
export const WORK_LOOKUPS_MAX = 24;
/** Checks at once. IMAP: one connection, one command at a time. JMAP: two requests a check, under a Worker's six open connections. */
export const CHECKS_AT_ONCE = { imap: 1, jmap: 3 } as const;

/** Whether each mail's one From passed DKIM and DMARC as Mailvalet checked it, in the order given. */
export type SenderChecks = (mails: readonly MailHead[]) => Promise<boolean[]>;

/** DNS for one piece of work: each question asked once, at most `max` asked. Past that no answer comes, which DMARC reads as temperror. */
export function sharedLookups(max: number, ask: Asker = lookup): Asker & { asked: () => number } {
	const answers = new Map<string, Promise<Answer | null>>();
	const shared = (name: string, type: RecordType): Promise<Answer | null> => {
		const key = `${type} ${name.toLowerCase()}`;
		const known = answers.get(key);
		if (known) return known;
		if (answers.size >= max) return Promise.resolve(null);
		const answer = ask(name, type);
		answers.set(key, answer);
		return answer;
	};
	return Object.assign(shared, { asked: () => answers.size });
}

const domainOf = (address: string): string => address.slice(address.lastIndexOf("@") + 1).replace(/\.$/, "");

/** The one From address a verdict passed DMARC for; null when it passed none, or the mail has more than one From. */
export function passedFrom(verdict: Verdict | null): string | null {
	if (!verdict || verdict.dmarc !== "pass" || verdict.fromFields !== 1 || verdict.fromSyntax !== "valid" || verdict.from.length !== 1) return null;
	const address = verdict.from[0] ?? "";
	return address.includes("@") && verdict.domain === domainOf(address) ? address : null;
}

/** A mail the server would not give (too large, gone) is unverified. A login refused or no answer ends the work, so a reconnect is marked. */
function unlessDown(error: unknown): null {
	if (error instanceof MailServerError && error.fault === "method") return null;
	throw error;
}

/** Checks for one piece of work on `server`, `atOnce` mails at a time. `now`: the time a signature is checked at. */
export function senderChecks(server: Pick<MailServer, "raw">, atOnce: number, now: () => Date = () => new Date()): SenderChecks {
	const lookups = sharedLookups(WORK_LOOKUPS_MAX);
	const checked = new Map<string, Promise<string | null>>();
	let reads = 0;

	const check = async (id: string): Promise<string | null> => {
		const bytes = await server.raw(id, CHECK_BYTES_MAX).catch(unlessDown);
		if (!bytes || bytes.byteLength > CHECK_BYTES_MAX) return null;
		// Loaded only for a mailbox that needs it: mailauth is a large part of the Worker.
		const { checkMail } = await import("./dkim.ts");
		return passedFrom(await checkMail(bytes, now(), { ask: lookups, passOnly: true }).catch(() => null));
	};

	const one = (mail: MailHead): Promise<boolean> => {
		const from = addressesOf(mail.from);
		if (from.length !== 1) return Promise.resolve(false);
		let passed = checked.get(mail.id);
		if (!passed) {
			if (reads >= CHECKS_MAX) return Promise.resolve(false);
			reads += 1;
			passed = check(mail.id);
			checked.set(mail.id, passed);
		}
		return passed.then((address) => address !== null && address === from[0]);
	};

	return async (mails) => {
		const verified: boolean[] = [];
		for (let at = 0; at < mails.length; at += atOnce) verified.push(...(await Promise.all(mails.slice(at, at + atOnce).map(one))));
		return verified;
	};
}
