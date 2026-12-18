// An agent inbox's address. Its local part is letters, digits, dots, dashes and underscores; never `+`, which belongs to the
// sender's `+tag`. Mail to `name+tag@domain` is mail to `name@domain`, so a base address and its tagged forms are one inbox.
import { normalize } from "../grants/rules.ts";

const LOCAL = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

/** The inbox address `to` names: lowercased, its `+tag` taken off. Null when it is not an address. */
export function baseOf(to: string): string | null {
	const one = normalize(to);
	const at = one.lastIndexOf("@");
	if (at < 1) return null;
	const local = one.slice(0, at).split("+")[0] ?? "";
	return local ? `${local}@${one.slice(at + 1)}` : null;
}

/** Whether `address` can be an inbox's own address: a plain local part, no tag. */
export function inboxAddress(address: string): boolean {
	const one = normalize(address);
	const at = one.lastIndexOf("@");
	return at > 0 && LOCAL.test(one.slice(0, at)) && !one.slice(0, at).includes("..");
}

/** The landing mailbox's folder for an inbox: `Mailvalet-<local part>-<4 id chars>`, letters, digits and dashes only. */
export function folderNameOf(address: string, id: string): string {
	const local = normalize(address).slice(0, normalize(address).lastIndexOf("@")).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
	return `Mailvalet-${local || "inbox"}-${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 4)}`;
}
