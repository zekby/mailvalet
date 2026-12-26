// A mailbox as the tools see it, whatever protocol its mail server speaks. The shapes and names follow JMAP Mail (RFC 8621).

export type Address = { name: string | null; email: string };
export type Folder = { id: string; name: string; role: string | null; parentId: string | null };
/** How much mail each folder holds, by folder id. */
export type Counts = Record<string, { total: number; unread: number }>;
export type Identity = { id: string; email: string; name: string };
export type Header = { name: string; value: string };
/** `charset`: the Content-Type's charset parameter, as the mail server read it; absent or null when it gives none. */
export type Part = { partId: string | null; blobId: string; type: string; name: string | null; size: number; charset?: string | null };

export type MailHead = {
	id: string;
	threadId: string;
	mailboxIds: Record<string, boolean>;
	keywords: Record<string, boolean>;
	from: Address[] | null;
	to: Address[] | null;
	cc: Address[] | null;
	replyTo: Address[] | null;
	subject: string | null;
	receivedAt: string;
	preview: string;
	hasAttachment: boolean;
	messageId: string[] | null;
	inReplyTo?: string[] | null;
	references: string[] | null;
	/** Raw `OTP-Token` header value (`draft-goto-otp-token`), if present. */
	otpToken?: string | null;
	/** True when `List-Unsubscribe` or `List-Id` marks bulk/list mail. */
	isBulk?: boolean;
	/** Every header in the mail's own order; read only when a sender rule needs the server's check (src/mail/verified.ts). */
	headers?: Header[];
	/** Whether the mailbox's own server checked the sender (src/mail/verified.ts). Set where the mailbox's server is opened (src/mailboxes/store.ts), on mail read with its headers. */
	verified?: boolean;
	/** Of an agent inbox only (src/gate/view.ts): whether the gate's stamp holds for this inbox. A mail without it is not the inbox's. */
	stamped?: boolean;
	/** Of an agent inbox only: false while the body was not checked against the stamp (a head), so its preview is not shown. */
	bodyHolds?: boolean;
};

export type MailFull = MailHead & {
	bcc: Address[] | null;
	textBody: Part[];
	htmlBody?: Part[];
	attachments: Part[];
	bodyValues: Record<string, { value: string; isTruncated: boolean }>;
};

export type Shape = { folders: Folder[]; identities: Identity[] };

/** A body past this is cut by the server; read_mail pages inside what came. */
export const BODY_BYTES = 400_000;

/** One condition of a search, named as in RFC 8621 4.4.1. `from`, `to`, `cc`: an address, a domain or a name. `after`, `before`: a time. */
export type Condition =
	| { inMailbox: string }
	| { inMailboxOtherThan: string[] }
	| { from: string }
	| { to: string }
	| { cc: string }
	| { subject: string }
	| { text: string }
	| { after: string }
	| { before: string }
	| { hasKeyword: string }
	| { notKeyword: string }
	| { hasAttachment: boolean };
export type Filter = Condition | { operator: "AND" | "OR"; conditions: Filter[] };

export type Query = { filter: Filter | null; limit: number; position: number; withHeaders: boolean };
/**
 * The newest mails a query matches, as heads, and how many match in all. `partial`: the server did not look at all the mail the
 * query may match, so newer or more matches may exist.
 */
export type Found = { mails: MailHead[]; total: number; partial: boolean };

/**
 * The mails that came into a folder since a cursor, oldest first, and the cursor to ask from next. `more`: others wait behind
 * these. `lost`: the server no longer knows what came since the cursor, so `ids` is empty and the new cursor starts now.
 */
export type News = { ids: string[]; cursor: string; more: boolean; lost: boolean };

export type NewDraft = {
	draftsId: string;
	from: Address;
	to: Address[];
	cc: Address[];
	bcc: Address[];
	subject: string;
	text: string;
	html: string;
	/** Message-IDs of the mail it answers and of that mail's own chain, without angle brackets. */
	inReplyTo: string[] | null;
	references: string[] | null;
	attachments: { blobId: string; type: string; name: string | null }[];
};

/** The folder with a role (`inbox`, `drafts`, `sent`, `trash`, `junk`, `archive`); null when the mailbox has none. */
export const folderOfRole = (all: readonly Folder[], role: string): Folder | null => all.find((folder) => folder.role === role) ?? null;

/** A folder's full name, parents first: `Work/Invoices`. */
export function pathOf(all: readonly Folder[], folder: Folder): string {
	const names: string[] = [folder.name];
	let parent = folder.parentId;
	for (let depth = 0; parent && depth < 12; depth++) {
		const above = all.find((one) => one.id === parent);
		if (!above) break;
		names.unshift(above.name);
		parent = above.parentId;
	}
	return names.join("/");
}

export const addressesOf = (...lists: (Address[] | null | undefined)[]): string[] => lists.flatMap((list) => list ?? []).map((one) => one.email.toLowerCase());

/** A server may put an account note in the sender's name. Never keep even a prefix of it. Check the raw value before trimming:
 * at most 80 Unicode code points, without controls, formatting marks, lone surrogates or line and paragraph breaks. */
export function senderName(value: unknown): string | null {
	if (typeof value !== "string" || !/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]{1,80}$/u.test(value)) return null;
	return value.trim() || null;
}

const REFERENCES_MAX = 20;

/** RFC 5322 §3.6.4 reply References chain: existing chain or In-Reply-To, plus Message-ID, deduplicated and capped at root + latest. */
export function referencesOf(mail: Pick<MailHead, "references" | "inReplyTo" | "messageId">): string[] | null {
	const base = mail.references?.length ? mail.references : (mail.inReplyTo ?? []);
	const all = [...new Set([...base, ...(mail.messageId ?? [])])];
	if (all.length === 0) return null;
	return all.length <= REFERENCES_MAX ? all : [all[0] as string, ...all.slice(-(REFERENCES_MAX - 1))];
}
