// What a grant on an agent inbox opens: the stored grant, held inside the inbox. Pure; read with every grant (src/grants/store.ts).
// The stored rules only narrow further: the inbox's folder is the only folder, its address the only From. Without a carrier
// (MAIL_OUT, src/gate/carrier.ts) the level stops at `draft`.
import type { Level, Rules } from "../grants/rules.ts";

export type Held = { level: Level; rules: Rules };

const SENDING: readonly Level[] = ["ask", "full"];

/** Only what is in both: the stored list narrows, it never widens. */
const within = (forced: string, stored: readonly string[] | undefined): string[] => (stored ? stored.filter((one) => one === forced) : [forced]);

export function heldInInbox(held: Held, inbox: { address: string; folderId: string | null }, sends: boolean): Held | null {
	if (!inbox.folderId) return null;
	const address = inbox.address.toLowerCase();
	const send = { ...held.rules.send, from: within(address, held.rules.send?.from) };
	return {
		level: !sends && SENDING.includes(held.level) ? "draft" : held.level,
		rules: { ...held.rules, folders: within(inbox.folderId, held.rules.folders), send },
	};
}
