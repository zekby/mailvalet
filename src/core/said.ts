// A sentence in two parts. `message` is words Mailvalet chose: it may be kept (the activity record, an ask's reason).
// `more` names mail data (an address, a folder, a file, a mail server's own words): the one who asked reads it, nothing keeps it.
// `block`: the kind of refusal the record counts (src/core/shield.ts); null for one that keeps nothing from the agent.
import type { ShieldKind } from "./shield.ts";

export class Said extends Error {
	readonly more: string | null;
	readonly block: ShieldKind | null;
	constructor(message: string, more: string | null = null, block: ShieldKind | null = null) {
		super(message);
		this.more = more;
		this.block = block;
	}
	/** Both parts, for the one who asked. */
	get whole(): string {
		return this.more ? `${this.message} ${this.more}` : this.message;
	}
}
