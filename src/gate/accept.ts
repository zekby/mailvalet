// Who may write to an agent inbox (`mailbox.accept`): the person's own rule, checked by the gate before a mail is let in.
import * as z from "zod";
import { matches, PATTERNS } from "../grants/rules.ts";

/** Mails one inbox takes an hour when its rule names no number. */
export const GATE_AN_HOUR = 100;

export const ACCEPT = z.strictObject({
	/** Only these senders, and only when Cloudflare passed their DMARC; at least one. Unset: any sender. */
	from: PATTERNS.optional(),
	/** Only mail whose sender passed DMARC. Unset: on. */
	verified: z.boolean().optional(),
	/** Mails an hour; past it the gate turns mail away until the next hour. */
	perHour: z.number().int().min(1).max(1000).optional(),
});
export type Accept = z.infer<typeof ACCEPT>;

/** What a new inbox takes: verified senders only. */
export const ACCEPT_DEFAULT: Accept = { verified: true };

/** The stored rule; null for text that does not fit, which takes no mail at all. */
export function acceptOf(json: string | null): Accept | null {
	try {
		const parsed = ACCEPT.safeParse(JSON.parse(json ?? ""));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** Whether the rule lets this mail in. A sender rule counts only a verified sender: a forged From opens nothing. */
export function admits(accept: Accept, from: readonly string[], verified: boolean): boolean {
	if (accept.verified !== false && !verified) return false;
	if (accept.from && !(verified && from.length === 1 && from.every((address) => matches(accept.from ?? [], address)))) return false;
	return true;
}
