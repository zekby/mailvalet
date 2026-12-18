// The words an answer says a state in. Every tool takes them from here, so one thing has one name.
import type { AskState } from "../asks/store.ts";

export const SEND_STATES = ["sent", "waiting_for_person", "sending", "declined", "failed"] as const;
export type SendState = (typeof SEND_STATES)[number];

/** A send that went to the person, by the state its ask has in D1 (src/asks/store.ts). */
export const ASK_STATE: Record<AskState, SendState> = { waiting: "waiting_for_person", running: "sending", sent: "sent", declined: "declined", failed: "failed" };

/** `needs_reconnect`: the person must connect the mailbox again. `unreachable`: its mail server did not answer this time. */
export const MAILBOX_STATES = ["ready", "needs_reconnect", "unreachable"] as const;
export type MailboxState = (typeof MAILBOX_STATES)[number];

/** What `get_attachment` gives of a file. */
export const FILE_KINDS = ["text", "image", "invite", "link"] as const;

/** An invite's `METHOD` (RFC 5546). */
export const INVITE_METHODS = ["publish", "request", "reply", "add", "cancel", "refresh", "counter", "declinecounter"] as const;
/** An attendee's `PARTSTAT`; one the reader does not know counts as `needs_action` (RFC 5545 3.2.12). */
export const ATTENDEE_STATES = ["needs_action", "accepted", "declined", "tentative", "delegated"] as const;
/** An event's `STATUS`. */
export const EVENT_STATES = ["confirmed", "tentative", "cancelled"] as const;
