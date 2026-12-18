// One person's agent inbox on a shared domain over a stand-in landing server that keeps what is written into it, for the gate's
// tests: receive(), the doors and the inbox's view.
import type { Env } from "../core/env.ts";
import { CLOUDFLARE_CHECK, type Inbound } from "../gate/inbound.ts";
import { type Opener, type Received, receive } from "../gate/receive.ts";
import { blockEnd, headersOf, latin1 } from "../mail/headers.ts";
import type { MailFull, Shape } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";
import { saveMailbox } from "../mailboxes/store.ts";
import { addUser, createD1, type Shim } from "./d1.ts";
import { testEnv } from "./mcp.ts";

export const NOW = 1_800_000_000;
export const USER = "u1";
export const INBOX = "inbox1";
export const SHARED = "agents.example.com";
export const ADDRESS = `bot@${SHARED}`;

export type Stored = { id: string; folder: string; bytes: Uint8Array; seen: boolean };
export type Landing = MailServer & { stored: Stored[]; folders: Shape["folders"] };

/** A landing server that keeps what is written into it, in memory. */
export function landingServer(): Landing {
	const unused = async (): Promise<never> => {
		throw new Error("not used here");
	};
	const stored: Stored[] = [];
	const folders: Shape["folders"] = [
		{ id: "inbox", name: "Inbox", role: "inbox", parentId: null },
		{ id: "drafts", name: "Drafts", role: "drafts", parentId: null },
		{ id: "f-bot", name: "Mailvalet-bot-inbo", role: null, parentId: null },
		{ id: "private", name: "Taxes", role: null, parentId: null },
	];
	const fullOf = (one: Stored): MailFull => ({
		id: one.id,
		threadId: one.id,
		mailboxIds: { [one.folder]: true },
		keywords: {},
		from: [{ name: null, email: "billing@shop.example" }],
		to: [{ name: null, email: ADDRESS }],
		cc: null,
		replyTo: null,
		subject: "Invoice",
		receivedAt: new Date(NOW * 1000).toISOString(),
		preview: "",
		hasAttachment: false,
		messageId: null,
		references: null,
		headers: headersOf(latin1(one.bytes.subarray(0, blockEnd(one.bytes).head))),
		bcc: null,
		textBody: [],
		attachments: [],
		bodyValues: {},
	});
	return {
		stored,
		folders,
		shape: async () => ({ folders, identities: [{ id: "me", email: "me@example.com", name: "" }] }),
		counts: unused,
		search: async () => ({ mails: stored.map(fullOf), total: stored.length, partial: false }),
		heads: async (ids) => stored.filter((one) => ids.includes(one.id)).map(fullOf),
		fulls: async (ids) => stored.filter((one) => ids.includes(one.id)).map(fullOf),
		news: unused,
		threadMailIds: unused,
		download: unused,
		createDraft: unused,
		destroyMails: unused,
		send: unused,
		organize: unused,
		raw: async (id) => stored.find((one) => one.id === id)?.bytes ?? null,
		deliver: async (folder, bytes, seen) => {
			const id = `m${stored.length + 1}`;
			stored.push({ id, folder, bytes, seen });
			return id;
		},
		makeFolder: async (name) => {
			folders.push({ id: `made-${name}`, name, role: null, parentId: null });
			return `made-${name}`;
		},
		close: async () => {},
	};
}

export type GateRig = { db: Shim; env: Env; landing: Landing; opener: Opener; opened: () => number; landingId: string };

/** A person with a landing mailbox and the inbox ADDRESS on the shared domain SHARED, folder `f-bot`. */
export async function gateRig(vars: Partial<Env> = { INBOX_DOMAINS: SHARED }): Promise<GateRig> {
	const db = createD1();
	addUser(db, USER);
	const env = testEnv(db, vars);
	const landing = landingServer();
	let opened = 0;
	const opener: Opener = async (_env, _box, work) => {
		opened += 1;
		return work(landing);
	};
	const place = { kind: "jmap" as const, sessionUrl: "https://jmap.example.com/session", apiUrl: "https://jmap.example.com/api", downloadUrl: "https://jmap.example.com/d", accountId: "a" };
	const saved = await saveMailbox(env, { userId: USER, address: "me@example.com", name: "me@example.com", username: "me@example.com", secret: "pw" }, place, NOW);
	const landingId = "id" in saved ? saved.id : "";
	db.sqlite
		.prepare(
			`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, kind, via_id, folder_id, accept)
			 VALUES (?1, ?2, ?3, ?3, 'inbox:' || ?1, '', '', '', ?3, '', 0, 'jmap', ?4, 'f-bot', '{"verified":true}')`,
		)
		.run(INBOX, USER, ADDRESS, landingId);
	db.sqlite.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, shared) VALUES (?1, ?2, ?3)").run(INBOX, USER, SHARED);
	return { db, env, landing, opener, opened: () => opened, landingId };
}

/** Moves the rig's inbox to an own, verified domain `d1` named SHARED, received through `provider`; SHARED is no longer shared. */
export function ownDomain(r: GateRig, provider: string, configEnc: string | null = null, vars: Partial<Env> = {}): void {
	r.env = testEnv(r.db, vars);
	r.db.sqlite
		.prepare("INSERT INTO inbox_domain (id, user_id, name, ownership, provider, config_enc, revision, created_at) VALUES ('d1', ?1, ?2, 'verified', ?3, ?4, 'r', 0)")
		.run(USER, SHARED, provider, configEnc);
	r.db.sqlite.prepare("UPDATE inbox_binding SET shared = NULL, domain_id = 'd1' WHERE mailbox_id = ?1").run(INBOX);
}

/** A mail to ADDRESS from shop.example, checked by Cloudflare as `dmarc`. */
export const gateMail = (extra = "", body = "Hello\r\n", dmarc = "pass"): Uint8Array =>
	new TextEncoder().encode(
		[
			`Authentication-Results: mx.cloudflare.net; dmarc=${dmarc} header.from=shop.example`,
			"Received: from mail.shop.example (mail.shop.example [192.0.2.1]) by mx.cloudflare.net",
			"From: Shop <billing@shop.example>",
			`To: ${ADDRESS}`,
			"Subject: Invoice",
			"Message-ID: <m1@shop.example>",
			...(extra ? [extra] : []),
			"",
			body,
		].join("\r\n"),
	);

/** receive() through the Cloudflare door. */
export const deliverTo = (r: GateRig, to: string, bytes: Uint8Array, more: Partial<Inbound> = {}): Promise<Received> =>
	receive(r.env, { to, raw: bytes, size: bytes.byteLength, door: { kind: "cloudflare" }, sender: CLOUDFLARE_CHECK, ...more }, NOW, r.opener);

export const countOf = (r: GateRig, sql: string, ...params: string[]): unknown => r.db.sqlite.prepare(sql).get(...params);
