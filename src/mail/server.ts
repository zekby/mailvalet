// What Mailvalet asks of a person's mail server. One implementation per protocol (src/jmap/server.ts, src/imap/server.ts); the tools
// know only this.
import { Said } from "../core/said.ts";
import type { Counts, Found, MailFull, MailHead, NewDraft, News, Query, Shape } from "./model.ts";

/** `refused`: the server did not take the password. `unreachable`: no usable answer. `method`: it answered a call with an error. */
export type Fault = "refused" | "unreachable" | "method";

export class MailServerError extends Said {
	readonly fault: Fault;
	/** The server's own name for a `method` fault, such as `notFound`. */
	readonly type: string | null;
	/** `more`: the mail server's own words for a `method` fault. */
	constructor(fault: Fault, message: string, type: string | null = null, more: string | null = null) {
		super(message, more);
		this.fault = fault;
		this.type = type;
	}
}

/** A file longer than the caller's `max` (`MailServer.download`). */
export const TOO_LARGE = "tooLarge";

/** The most bytes of files one draft carries on from the mail it forwards: they pass through this Worker's memory together. */
export const FORWARD_BYTES_MAX = 25_000_000;

export type Mark = "read" | "unread" | "flagged" | "unflagged";
/** `visible`: the folders the agent sees, null for all. A moved mail leaves those folders and no others. */
export type Move = { to: string; visible: readonly string[] | null };
/** `failed`: the mails the server did not change. `renamed`: a mail whose id the change replaced, old id to new; null when the server did not say the new one. */
export type Organized = { failed: string[]; renamed: Record<string, string | null> };
/** A draft to send as one of the mailbox's identities, and where it goes once it left. */
export type Outgoing = { mailId: string; identityId: string; draftsId: string; sentId: string | null };
/** `refused`: recipients the server would not take. The mail left to the others. */
export type Sent = { refused: string[] };

export interface MailServer {
	/** Folders and sending addresses, read once. */
	shape(): Promise<Shape>;
	counts(): Promise<Counts>;
	search(query: Query): Promise<Found>;
	/** Heads of the mails that exist among `ids`. */
	heads(ids: readonly string[], withHeaders: boolean): Promise<MailHead[]>;
	/** Whole mails: head, text body and the list of attached files. */
	fulls(ids: readonly string[], withHeaders: boolean, withHtml?: boolean): Promise<MailFull[]>;
	/**
	 * At most `max` of the mail that newly arrived in a folder since `cursor`; with null nothing, only the cursor that starts now.
	 * Mail moved there from another folder is told over IMAP, where it gets a new id, and not over JMAP (src/jmap/news.ts).
	 */
	news(folderId: string, cursor: string | null, max: number): Promise<News>;
	/** The ids of every mail in a conversation, oldest first. */
	threadMailIds(threadId: string, seed?: Pick<MailHead, "id" | "messageId" | "inReplyTo" | "references">): Promise<string[]>;
	/**
	 * One file of the mailbox, by the blob id of a mail's part. `max`: the most bytes the caller takes; a server that holds the file
	 * in memory stops there (a `tooLarge` fault), one that streams it leaves the limit to the reader.
	 */
	download(blobId: string, name: string, type: string, max?: number): Promise<Response>;
	/** Writes a draft into Drafts; the id of the new mail. */
	createDraft(draft: NewDraft): Promise<string>;
	/** Removes mails for good. Used only for a draft Mailvalet wrote and is replacing. */
	destroyMails(ids: readonly string[]): Promise<void>;
	/** Sends a draft. Once it left it is in Sent and no longer a draft, so a sent mail never looks unsent. */
	send(out: Outgoing): Promise<Sent>;
	organize(mails: readonly MailHead[], mark: Mark | null, move: Move | null): Promise<Organized>;
	/** A whole mail as the server keeps it; null when it has none by that id. Refuses (a `method` fault) past `max` bytes. */
	raw(id: string, max: number): Promise<Uint8Array | null>;
	/** Writes a whole mail into a folder, marked read when `seen`; the id of the new mail. */
	deliver(folderId: string, raw: Uint8Array, seen: boolean): Promise<string>;
	/** Makes a folder at the top of the mailbox; its id. */
	makeFolder(name: string): Promise<string>;
	/** Ends what the work opened. */
	close(): Promise<void>;
}
