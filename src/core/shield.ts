// What Mailvalet kept from an agent in one call, counted by kind for the activity record (src/mcp/activity.ts `Detail.shield`).
// Counts only: no word, address, folder or mail id of what was kept is written, and no count enters an answer or an event.

/** `kept`: mails a grant hides. `cleaned`: text taken out of what an agent read or wrote. `refused`: calls that did not run. */
export type ShieldGroup = "kept" | "cleaned" | "refused";

export const SHIELD_GROUP = {
	codes: "kept",
	own: "kept",
	unverified: "kept",
	hidden: "cleaned",
	invisible: "cleaned",
	bidi: "cleaned",
	tags: "cleaned",
	picture: "cleaned",
	paused: "refused",
	no_mailbox: "refused",
	level: "refused",
	mail: "refused",
	folder: "refused",
	trash_junk: "refused",
	send_from: "refused",
	send_reply: "refused",
	send_to: "refused",
	send_cap: "refused",
	outreach_people: "refused",
	outreach_links: "refused",
	outreach_repeat: "refused",
	outreach_cap: "refused",
	manager: "refused",
} as const satisfies Record<string, ShieldGroup>;

export type ShieldKind = keyof typeof SHIELD_GROUP;
export const SHIELD_KINDS = Object.keys(SHIELD_GROUP) as ShieldKind[];

/** Kind to count. A kind met nowhere is left out. */
export type Shield = Partial<Record<ShieldKind, number>>;

/** What was taken out of one mail's text, or one file's. */
export type Taken = Set<ShieldKind>;

/** The key of what a whole call met once, as a refusal. */
const CALL = "";

/** The kinds one call met. Each counts what it was met in once, however often: a mail read twice in one call is one. */
export class Tally {
	readonly #met = new Map<ShieldKind, Set<string>>();

	/** `what`: the mail, file or draft it was met in, held only while the call runs. */
	add(kind: ShieldKind, what: string = CALL): void {
		const met = this.#met.get(kind) ?? new Set<string>();
		met.add(what);
		this.#met.set(kind, met);
	}

	addTaken(taken: Taken, what: string): void {
		for (const kind of taken) this.add(kind, what);
	}

	/** The counts, or undefined when the call met nothing. */
	shield(): Shield | undefined {
		if (this.#met.size === 0) return undefined;
		return Object.fromEntries([...this.#met].map(([kind, met]) => [kind, met.size])) as Shield;
	}
}

/** A shield of one refusal. */
export const blocked = (kind: ShieldKind | null): Shield | undefined => (kind ? { [kind]: 1 } : undefined);
