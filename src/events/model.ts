// The events an agent can ask for (MCP Events, SEP-3415): new mail in a folder of a mailbox it may read. One happening under two
// names, by how it is told: an agent that asks again and again polls `mail.received`; an agent that is not there is posted
// `mail.received.webhook`. An event names the mail by id only; the agent reads it with read_mail, through its grant.
import { EventsError } from "@modelcontextprotocol/server/ext/events";
import * as z from "zod";
import { allows } from "../grants/rules.ts";
import { boxNamed, type GrantedMailbox } from "../grants/store.ts";
import type { MailHead, Shape } from "../mail/model.ts";
import { closed, NO_MAILBOX, PAUSED, type State } from "../mcp/call.ts";
import type { Caller } from "../tools/kit.ts";
import { RECONNECT } from "../tools/mailboxes.ts";
import type { Tally } from "../core/shield.ts";
import { hiddenWhy, withheld } from "../tools/view.ts";

export const RECEIVED = "mail.received";
export const HOOKED = "mail.received.webhook";

export const ARGS = z.strictObject({
	mailbox: z.string().max(254).describe("A `mailbox` value of list_mailboxes"),
	folder: z.string().max(200).optional().describe("Folder name, path or id. Without it: the inbox"),
});
export type Args = z.infer<typeof ARGS>;
/** The folder watched when the agent names none: the one with the inbox role. */
export const INBOX = "inbox";

export const PAYLOAD = z.strictObject({ mailbox: z.string().describe("The mailbox's id"), mail: z.string().describe("The mail's id, for read_mail") });
export type Payload = z.infer<typeof PAYLOAD>;
export type MailEvent = { eventId: string; timestamp: string; data: Payload };

/** Who a subscription belongs to, as the SDK keeps it: the person and the agent. */
export const principalOf = (caller: Caller): string => JSON.stringify([caller.userId, caller.clientId]);

export function callerOf(principal: string | null): Caller {
	const [userId, clientId] = principal ? (JSON.parse(principal) as unknown[]) : [];
	if (typeof userId !== "string" || typeof clientId !== "string") throw new EventsError("forbidden", "No caller.");
	return { userId, clientId };
}

/** The mailbox as the agent's grant opens it for reading now. The same gate as a reading tool's (src/mcp/call.ts). */
export function readableBox({ paused, granted }: State, named: string): GrantedMailbox {
	if (paused) throw new EventsError("forbidden", PAUSED);
	const box = boxNamed(granted, named);
	if (!box) throw new EventsError("forbidden", NO_MAILBOX);
	if (!allows(box.level, box.rules, "read")) throw new EventsError("forbidden", closed(box, "read"));
	if (box.error) throw new EventsError("forbidden", RECONNECT);
	return box;
}

/**
 * The mails the grant shows among those that came, as events in the order they came. `shield` counts the ones it keeps back,
 * for a record the caller writes anyway: a poll that met only hidden mail writes none, so its timing tells nothing.
 */
export function eventsOf(box: GrantedMailbox, shape: Shape, ids: readonly string[], heads: readonly MailHead[], now: number, ownSender: string | undefined, shield: Tally): MailEvent[] {
	return heads
		.filter((mail) => {
			const why = hiddenWhy(box.rules, mail, shape.folders, now, ownSender);
			withheld(shield, why, mail.id);
			return why === null;
		})
		.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
		.map((mail) => ({ eventId: `${box.id}:${mail.id}`, timestamp: mail.receivedAt, data: { mailbox: box.id, mail: mail.id } }));
}
