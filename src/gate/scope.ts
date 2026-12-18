// What a grant on an agent inbox opens: the stored grant, held inside the inbox. Pure; read with every grant (src/grants/store.ts).
// The stored rules only narrow further: the inbox's folder is the only folder, its address the only From. An inbox that does not
// send now (src/domains/hold.ts) stops at `draft`. On a shared domain it only answers the verified sender of a mail it got, a few a day.
import type { Hold } from "../domains/hold.ts";
import { SHARED_RECIPIENTS_A_DAY } from "../domains/names.ts";
import type { Level, Rules } from "../grants/rules.ts";

export type Held = { level: Level; rules: Rules };

const SENDING: readonly Level[] = ["ask", "full"];

/** Only what is in both: the stored list narrows, it never widens. */
const within = (forced: string, stored: readonly string[] | undefined): string[] => (stored ? stored.filter((one) => one === forced) : [forced]);

/** The send rules of a shared domain, over what was stored: answers to the verified sender only, and no more a day than the cap. */
const sharedSend = (stored: Rules["send"]): Rules["send"] => ({ replyOnly: true, senderOnly: true, perDay: Math.min(stored?.perDay ?? SHARED_RECIPIENTS_A_DAY, SHARED_RECIPIENTS_A_DAY) });

export function heldInInbox(held: Held, inbox: { address: string; folderId: string | null }, hold: Hold): Held | null {
	if (!inbox.folderId) return null;
	const address = inbox.address.toLowerCase();
	const send = { ...held.rules.send, from: within(address, held.rules.send?.from), ...(hold.kind === "shared" ? sharedSend(held.rules.send) : {}) };
	return {
		level: !hold.sends && SENDING.includes(held.level) ? "draft" : held.level,
		rules: { ...held.rules, folders: within(inbox.folderId, held.rules.folders), send },
	};
}
