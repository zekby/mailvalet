// A small JMAP mail server behind `fetch`, for tests: session, folders, identities, queries with the filters Mailvalet sends,
// Email/get and Email/set, sending, and file downloads. It answers 401 without the right password, as many do, or like Stalwart
// with `anonymousSession`: a session with no accounts at /jmap/session.
import type { Address, Folder, Header } from "../mail/model.ts";

export const ORIGIN = "https://example.com";
export const PASSWORD = "app-password";
const ACCOUNT = "acc1";

export type FakeMail = {
	id: string;
	threadId: string;
	mailboxIds: Record<string, boolean>;
	keywords: Record<string, boolean>;
	from: Address[];
	to: Address[];
	cc: Address[];
	bcc: Address[];
	replyTo: Address[] | null;
	subject: string;
	receivedAt: string;
	text: string;
	/** When set, the body is this HTML and `text` is only the preview. */
	html?: string;
	/** Optional HTML alternative alongside `text` (for `multipart/alternative` testing). */
	htmlAlt?: string;
	/** `type` without parameters and `charset` apart, as a JMAP server tells them. */
	attachments: { blobId: string; type: string; name: string; size: number; charset?: string | null }[];
	/** Whether the server's Authentication-Results says DMARC passed. */
	verified: boolean;
	messageId: string[];
	inReplyTo?: string[] | null;
	references: string[] | null;
	/** Headers above the server's own, as a gate's stamp is (src/gate/stamp.ts). */
	extraHeaders?: Header[];
	otpToken?: string | null;
	listUnsubscribe?: string | null;
	listId?: string | null;
};

export type Fake = {
	folders: Folder[];
	identities: { id: string; email: string; name: string }[];
	mails: FakeMail[];
	/** The id of every mail ever made, in order: the account's state is how many there are. */
	made: string[];
	/** States below this are too old to count changes from. */
	forgotten: number;
	blobs: Map<string, string | Uint8Array>;
	/** Every send: the mail's id and who it went to. */
	sent: { emailId: string; to: string[] }[];
	/** Requests seen, as `METHOD path` and, for API calls, the method names. */
	seen: string[];
	password: string;
	/** When set, a send goes out but its move to Sent is refused in the same call: for the mail, or with "error" as a whole. */
	refuseMove: boolean | "error";
	/** When set, discovery without a password is answered as Stalwart does: a redirect, then a session with no accounts. */
	anonymousSession: boolean;
	/** When true, submission capability fails with unknownCapability; when "account", Identity/get fails with accountNotSupportedByMethod. */
	readOnly: boolean | "account";
	add: (mail: Partial<FakeMail> & { id: string }) => FakeMail;
	mail: (id: string) => FakeMail | undefined;
};

const person = (email: string): Address => ({ name: null, email });
const folder = (id: string, name: string, role: string | null): Folder => ({ id, name, role, parentId: null });

type Filter = Record<string, unknown>;

const has = (list: Address[] | null, text: unknown): boolean => (list ?? []).some((one) => one.email.includes(String(text).toLowerCase()) || (one.name ?? "").toLowerCase().includes(String(text).toLowerCase()));

function matches(mail: FakeMail, filter: Filter | undefined): boolean {
	if (!filter) return true;
	if (typeof filter.operator === "string") {
		const parts = (filter.conditions as Filter[]).map((one) => matches(mail, one));
		return filter.operator === "OR" ? parts.some(Boolean) : filter.operator === "NOT" ? !parts.some(Boolean) : parts.every(Boolean);
	}
	return Object.entries(filter).every(([key, value]) => {
		if (key === "inMailbox") return mail.mailboxIds[String(value)] === true;
		if (key === "inMailboxOtherThan") return Object.keys(mail.mailboxIds).some((id) => !(value as string[]).includes(id));
		if (key === "from") return has(mail.from, value);
		if (key === "to") return has(mail.to, value);
		if (key === "cc") return has(mail.cc, value);
		if (key === "subject") return mail.subject.toLowerCase().includes(String(value).toLowerCase());
		if (key === "text") return `${mail.subject}\n${mail.text}`.toLowerCase().includes(String(value).toLowerCase());
		if (key === "after") return mail.receivedAt >= String(value);
		if (key === "before") return mail.receivedAt < String(value);
		if (key === "hasKeyword") return mail.keywords[String(value)] === true;
		if (key === "notKeyword") return mail.keywords[String(value)] !== true;
		if (key === "hasAttachment") return mail.attachments.length > 0 === value;
		throw new Error(`fake JMAP: unknown filter ${key}`);
	});
}

/** The headers the server gives of a mail, without the ones put above them. */
export function serverHeadersOf(mail: FakeMail): Header[] {
	return [
		{ name: "Received", value: " from mx.sender.example by mx.example.com" },
		{ name: "Authentication-Results", value: ` mx.example.com; dkim=pass; dmarc=${mail.verified ? "pass" : "fail"} header.from=${mail.from[0]?.email.split("@")[1] ?? ""}` },
		{ name: "Received", value: " from somewhere else" },
	];
}

/** A body part with only the `bodyProperties` asked for, as a JMAP server answers. */
const partWith = (bodyProperties: string[] | undefined) => (part: Record<string, unknown>): Record<string, unknown> =>
	bodyProperties ? Object.fromEntries(bodyProperties.map((name) => [name, part[name] ?? null])) : part;

function shown(mail: FakeMail, properties: string[], fetchHtml = false, maxBytes?: number, bodyProperties?: string[]): Record<string, unknown> {
	const parts = partWith(bodyProperties);
	const type = mail.html === undefined ? "text/plain" : "text/html";
	const clip = (value: string) => (maxBytes !== undefined && value.length > maxBytes ? { value: value.slice(0, maxBytes), isTruncated: true } : { value, isTruncated: false });
	const bodyValues: Record<string, { value: string; isTruncated: boolean }> = { "1": clip(mail.html ?? mail.text) };
	const htmlBody =
		mail.html !== undefined
			? [{ partId: "1", blobId: `body-${mail.id}`, type: "text/html", name: null, size: mail.html.length }]
			: mail.htmlAlt !== undefined
				? [{ partId: "2", blobId: `html-${mail.id}`, type: "text/html", name: null, size: mail.htmlAlt.length }]
				: [];
	if (fetchHtml && mail.htmlAlt !== undefined) bodyValues["2"] = clip(mail.htmlAlt);
	const all: Record<string, unknown> = {
		...mail,
		preview: mail.text.slice(0, 200),
		hasAttachment: mail.attachments.length > 0,
		headers: [...(mail.extraHeaders ?? []), ...serverHeadersOf(mail)],
		"header:OTP-Token": mail.otpToken ?? null,
		"header:List-Unsubscribe": mail.listUnsubscribe ?? null,
		"header:List-Id": mail.listId ?? null,
		textBody: [{ partId: "1", blobId: `body-${mail.id}`, type, name: null, size: (mail.html ?? mail.text).length }].map(parts),
		htmlBody: htmlBody.map(parts),
		bodyValues,
		attachments: mail.attachments.map((file) => parts({ partId: null, ...file })),
	};
	return Object.fromEntries(["id", ...properties].filter((name) => name in all).map((name) => [name, all[name]]));
}

function patch(mail: FakeMail, change: Record<string, unknown>): void {
	for (const [path, value] of Object.entries(change)) {
		const [field, key] = path.split("/") as ["mailboxIds" | "keywords", string | undefined];
		if (field !== "mailboxIds" && field !== "keywords") throw new Error(`fake JMAP: unknown patch ${path}`);
		if (key === undefined) mail[field] = value as Record<string, boolean>;
		else if (value === null) delete mail[field][key];
		else mail[field][key] = true;
	}
}

/** Puts the fake server behind `fetch` and returns it. Everything outside its origin answers 404. */
export function fakeJmap(): Fake {
	let next = 100;
	const fake: Fake = {
		folders: [folder("inbox", "Inbox", "inbox"), folder("drafts", "Drafts", "drafts"), folder("sent", "Sent Items", "sent"), folder("trash", "Deleted Items", "trash"), folder("junk", "Junk Mail", "junk"), folder("bills", "Invoices", null)],
		identities: [{ id: "i1", email: "me@example.com", name: "Me" }],
		mails: [],
		made: [],
		forgotten: 0,
		blobs: new Map(),
		sent: [],
		seen: [],
		password: PASSWORD,
		refuseMove: false,
		anonymousSession: false,
		readOnly: false,
		add(mail) {
			const whole: FakeMail = {
				threadId: `t-${mail.id}`,
				mailboxIds: { inbox: true },
				keywords: {},
				from: [person("friend@sender.example")],
				to: [person("me@example.com")],
				cc: [],
				bcc: [],
				replyTo: null,
				subject: "Hello",
				receivedAt: "2026-11-10T10:00:00Z",
				text: "Hi there.",
				attachments: [],
				verified: true,
				messageId: [`${mail.id}@sender.example`],
				inReplyTo: null,
				references: null,
				otpToken: null,
				listUnsubscribe: null,
				listId: null,
				...mail,
			};
			fake.mails.push(whole);
			fake.made.push(whole.id);
			return whole;
		},
		mail: (id) => fake.mails.find((one) => one.id === id),
	};

	const method = (name: string, args: Record<string, unknown>, answers: Map<string, Record<string, unknown>>): Record<string, unknown>[] => {
		const idsOf = (): string[] => {
			const ref = args["#ids"] as { resultOf: string; path: string } | undefined;
			return ref ? ((answers.get(ref.resultOf)?.[ref.path.slice(1)] ?? []) as string[]) : ((args.ids ?? []) as string[]);
		};
		if (name === "Mailbox/get") {
			const list = fake.folders.map((one) => ({ id: one.id, name: one.name, role: one.role, parentId: one.parentId, totalEmails: fake.mails.filter((mail) => mail.mailboxIds[one.id]).length, unreadEmails: 0 }));
			return [{ list }];
		}
		if (name === "Mailbox/set") {
			const created: Record<string, { id: string }> = {};
			for (const [key, made] of Object.entries((args.create ?? {}) as Record<string, { name: string }>)) {
				const id = `folder${next++}`;
				fake.folders.push(folder(id, made.name, null));
				created[key] = { id };
			}
			return [{ created }];
		}
		if (name === "Identity/get") {
			if (fake.readOnly === "account") return [{ error: "accountNotSupportedByMethod" }];
			return [{ list: fake.identities }];
		}
		if (name === "Email/query") {
			const found = fake.mails.filter((mail) => matches(mail, args.filter as Filter | undefined)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
			const position = Number(args.position ?? 0);
			return [{ ids: found.slice(position, position + Number(args.limit ?? 50)).map((mail) => mail.id), total: found.length }];
		}
		if (name === "Email/get") {
			const list = idsOf().map((id) => fake.mail(id)).filter((mail): mail is FakeMail => mail !== undefined);
			const maxBytes = typeof args.maxBodyValueBytes === "number" ? args.maxBodyValueBytes : undefined;
			return [{ state: String(fake.made.length), list: list.map((mail) => shown(mail, (args.properties ?? []) as string[], args.fetchHTMLBodyValues === true, maxBytes, args.bodyProperties as string[] | undefined)) }];
		}
		if (name === "Email/changes") {
			const since = Number(args.sinceState);
			if (since < fake.forgotten) return [{ error: "cannotCalculateChanges" }];
			const upTo = Math.min(fake.made.length, since + Number(args.maxChanges));
			return [{ oldState: String(since), newState: String(upTo), hasMoreChanges: upTo < fake.made.length, created: fake.made.slice(since, upTo), updated: [], destroyed: [] }];
		}
		if (name === "Thread/get") {
			const ids = idsOf();
			return [{ list: ids.map((id) => ({ id, emailIds: fake.mails.filter((mail) => mail.threadId === id).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).map((mail) => mail.id) })) }];
		}
		if (name === "Email/set") {
			const created: Record<string, { id: string }> = {};
			for (const [key, raw] of Object.entries((args.create ?? {}) as Record<string, Record<string, unknown>>)) {
				const values = raw.bodyValues as Record<string, { value: string }>;
				const id = `m${next++}`;
				fake.add({
					id,
					mailboxIds: raw.mailboxIds as Record<string, boolean>,
					keywords: raw.keywords as Record<string, boolean>,
					from: raw.from as Address[],
					to: (raw.to ?? []) as Address[],
					cc: (raw.cc ?? []) as Address[],
					bcc: (raw.bcc ?? []) as Address[],
					subject: String(raw.subject),
					text: values.text?.value ?? "",
					html: values.html?.value,
					attachments: ((raw.attachments ?? []) as { blobId: string; type: string; name: string }[]).map((file) => ({ ...file, size: 1 })),
					inReplyTo: (raw.inReplyTo ?? null) as string[] | null,
					references: (raw.references ?? null) as string[] | null,
					receivedAt: "2026-11-11T00:00:00Z",
				});
				created[key] = { id };
			}
			const notUpdated: Record<string, { type: string }> = {};
			for (const [id, change] of Object.entries((args.update ?? {}) as Record<string, Record<string, unknown>>)) {
				const mail = fake.mail(id);
				if (mail) patch(mail, change);
				else notUpdated[id] = { type: "notFound" };
			}
			for (const id of (args.destroy ?? []) as string[]) fake.mails = fake.mails.filter((mail) => mail.id !== id);
			return [{ created, notUpdated }];
		}
		if (name === "EmailSubmission/set") {
			const send = (args.create as { send: { emailId: string; identityId: string } }).send;
			const mail = fake.mail(send.emailId);
			if (!mail || !fake.identities.some((one) => one.id === send.identityId)) return [{ notCreated: { send: { type: "invalidProperties", description: "no such mail or identity" } } }];
			fake.sent.push({ emailId: mail.id, to: [...mail.to, ...mail.cc, ...mail.bcc].map((one) => one.email) });
			const after = (args.onSuccessUpdateEmail as Record<string, Record<string, unknown>> | undefined)?.["#send"];
			const created = { created: { send: { id: `s${next++}` } } };
			if (fake.refuseMove === "error") return [created, { error: "serverFail" }];
			if (fake.refuseMove) return [created, { notUpdated: { [mail.id]: { type: "forbidden" } } }];
			if (after) patch(mail, after);
			return [created, { updated: { [mail.id]: null } }];
		}
		throw new Error(`fake JMAP: unknown method ${name}`);
	};

	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		const verb = init.method ?? "GET";
		if (url.origin !== ORIGIN) return new Response("not found", { status: 404 });
		const auth = new Headers(input instanceof Request && !init.headers ? input.headers : init.headers).get("authorization") ?? "";
		const isJmapPath = url.pathname === "/.well-known/jmap" || url.pathname === "/jmap/session" || url.pathname === "/jmap/" || url.pathname.startsWith("/jmap/download/");
		if (!isJmapPath) {
			if (auth) fake.seen.push(`${verb} ${url.pathname} 404`);
			return new Response("not found", { status: 404 });
		}
		const right = auth === `Basic ${btoa(`me@example.com:${fake.password}`)}`;
		if (!auth && fake.anonymousSession && verb === "GET" && url.pathname === "/.well-known/jmap") {
			fake.seen.push(`${verb} ${url.pathname} anonymous`);
			return new Response(null, { status: 307, headers: { location: "/jmap/session" } });
		}
		if (!auth && fake.anonymousSession && verb === "GET" && url.pathname === "/jmap/session") {
			fake.seen.push(`${verb} ${url.pathname} anonymous`);
			return Response.json({ capabilities: { "urn:ietf:params:jmap:core": {}, "urn:ietf:params:jmap:mail": {} }, accounts: {}, primaryAccounts: {} });
		}
		if (!right) {
			fake.seen.push(`${verb} ${url.pathname} 401`);
			return new Response("unauthorized", { status: 401 });
		}
		if (url.pathname === "/.well-known/jmap") {
			fake.seen.push(`${verb} ${url.pathname}`);
			return new Response(null, { status: 307, headers: { location: "/jmap/session" } });
		}
		if (url.pathname === "/jmap/session") {
			fake.seen.push(`${verb} ${url.pathname}`);
			return Response.json({
				apiUrl: `${ORIGIN}/jmap/`,
				downloadUrl: `${ORIGIN}/jmap/download/{accountId}/{blobId}/{name}?accept={type}`,
				primaryAccounts: { "urn:ietf:params:jmap:mail": ACCOUNT },
				accounts: { [ACCOUNT]: { accountCapabilities: { "urn:ietf:params:jmap:mail": {}, ...(fake.readOnly ? {} : { "urn:ietf:params:jmap:submission": {} }) } } },
			});
		}
		if (url.pathname === "/jmap/" && verb === "POST") {
			const body = JSON.parse(String(init.body)) as { using?: string[]; methodCalls: [string, Record<string, unknown>, string][] };
			fake.seen.push(`POST /jmap/ ${body.methodCalls.map(([name]) => name).join(",")}`);
			if (fake.readOnly === true && body.using?.includes("urn:ietf:params:jmap:submission")) {
				return Response.json({ type: "urn:ietf:params:jmap:error:unknownCapability", status: 400, detail: "submission not supported" }, { status: 400 });
			}
			const answers = new Map<string, Record<string, unknown>>();
			const methodResponses: [string, Record<string, unknown>, string][] = [];
			for (const [name, args, id] of body.methodCalls) {
				const [first, ...more] = method(name, args, answers);
				if (typeof first?.error === "string") {
					methodResponses.push(["error", { type: first.error }, id]);
					break;
				}
				answers.set(id, first ?? {});
				methodResponses.push([name, first ?? {}, id], ...more.map((one): [string, Record<string, unknown>, string] => (typeof one.error === "string" ? ["error", { type: one.error }, id] : ["Email/set", one, id])));
			}
			return Response.json({ methodResponses });
		}
		if (url.pathname.startsWith("/jmap/download/")) {
			const blobId = decodeURIComponent(url.pathname.split("/")[4] ?? "");
			fake.seen.push(`GET download ${blobId}`);
			const blob = fake.blobs.get(blobId);
			return blob === undefined ? new Response("no blob", { status: 404 }) : new Response(typeof blob === "string" ? blob : blob.slice());
		}
		return new Response("not found", { status: 404 });
	}) as typeof fetch;
	return fake;
}
