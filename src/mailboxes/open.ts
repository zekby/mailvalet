// A mailbox's mail server, opened for one piece of work (`withServer`): the password or tokens of the row that holds them, the
// protocol client, and the mark of whether each mail's sender is verified. An agent inbox sees its landing server through the gate.
// A login the server refused marks the mailbox to be connected again (`markMailbox`).
import { open, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { carrierOf } from "../gate/carriers/carrier.ts";
import { gateKey } from "../gate/stamp.ts";
import { gateView } from "../gate/view.ts";
import type { Secret } from "../imap/login.ts";
import { basicAuth } from "../jmap/client.ts";
import { jmapServer } from "../jmap/server.ts";
import { addressesOf, type MailHead } from "../mail/model.ts";
import { CHECKS_AT_ONCE, senderChecks } from "../mail/sender-check.ts";
import type { MailServer } from "../mail/server.ts";
import { senderVerified, trustOf } from "../mail/verified.ts";
import { signInOf } from "./oauth/places.ts";
import { tokenSource } from "./oauth/tokens.ts";
import type { Mailbox } from "./store.ts";

type Login = Pick<Mailbox, "id" | "kind" | "address" | "name" | "sessionUrl" | "apiUrl" | "downloadUrl" | "accountId" | "smtpUrl" | "username" | "auth" | "secretEnc" | "authRevision" | "serverId" | "viaId" | "folderId">;

/** How many more mails read with headers the piece of work can check for a sender rule; unbounded where it checks none. */
export type Room = () => number;
const UNBOUNDED: Room = () => Number.POSITIVE_INFINITY;
/** The server for one piece of work, and its room. */
type Opened = { server: MailServer; room: Room };

const IMAPS_PORT = 993;

/**
 * The server, with every mail read with its headers marked by whether its sender is verified: by the mailbox's own server, in an
 * Authentication-Results under an authserv-id `trusted` for the host signed in at; where none is trusted, by Mailvalet's own DKIM
 * and DMARC check of the whole mail (src/mail/sender-check.ts). The mark is made here because here is where it is known whose
 * results count. Mail read without headers, wanted by no sender rule, is never checked: no whole mail is read for it. With the
 * server comes its room for checks.
 */
function marking(server: MailServer, trusted: readonly string[], atOnce: number): Opened {
	const checks = trusted.length === 0 ? senderChecks(server, atOnce) : null;
	const marked = async <M extends MailHead>(mails: readonly M[], withHeaders: boolean): Promise<M[]> => {
		if (!checks || !withHeaders) return mails.map((mail) => ({ ...mail, verified: senderVerified(mail.headers, addressesOf(mail.from), trusted) }));
		const passed = await checks(mails);
		return mails.map((mail, at) => ({ ...mail, verified: passed[at] === true }));
	};
	const wrapped: MailServer = {
		shape: () => server.shape(),
		counts: () => server.counts(),
		search: async (query) => {
			const found = await server.search(query);
			return { ...found, mails: await marked(found.mails, query.withHeaders) };
		},
		heads: async (ids, withHeaders) => marked(await server.heads(ids, withHeaders), withHeaders),
		fulls: async (ids, withHeaders, withHtml) => marked(await server.fulls(ids, withHeaders, withHtml), withHeaders),
		news: (folderId, cursor, max) => server.news(folderId, cursor, max),
		threadMailIds: (threadId, seed) => server.threadMailIds(threadId, seed),
		download: (blobId, name, type, max) => server.download(blobId, name, type, max),
		createDraft: (draft) => server.createDraft(draft),
		destroyMails: (ids) => server.destroyMails(ids),
		send: (out) => server.send(out),
		organize: (mails, mark, move) => server.organize(mails, mark, move),
		raw: (id, max) => server.raw(id, max),
		deliver: (folderId, bytes, seen) => server.deliver(folderId, bytes, seen),
		makeFolder: (name) => server.makeFolder(name),
		close: () => server.close(),
	};
	return { server: wrapped, room: checks?.room ?? UNBOUNDED };
}

/**
 * The landing server's protocol client, signed in with the password or tokens of `box.serverId`: the row that holds them, and the
 * one a token refresh writes to. A refresh during the work sets `box.secretEnc` to the bundle it holds, so a reconnect mark is
 * made against that one.
 */
async function protocolOf(env: Env, box: Login): Promise<MailServer> {
	const { auth } = box;
	const held = { id: box.serverId, secretEnc: box.secretEnc, authRevision: box.authRevision };
	const secret: Secret = auth === "password" ? { pass: await open(await tokenKey(env.TOKEN_KEY), box.secretEnc, box.serverId) } : { token: tokenSource(env, { ...held, auth }, (sealed) => (box.secretEnc = sealed)) };
	if (box.kind === "jmap") return jmapServer({ apiUrl: box.apiUrl, downloadUrl: box.downloadUrl, accountId: box.accountId, auth: basicAuth(box.username, "pass" in secret ? secret.pass : ""), sessionUrl: box.sessionUrl });
	const smtp = new URL(box.smtpUrl ?? "");
	// Loaded only for a mailbox that needs it: the IMAP and SMTP clients are most of the Worker's code.
	const { imapServer } = await import("../imap/server.ts");
	return imapServer({
		host: new URL(box.sessionUrl).hostname,
		port: IMAPS_PORT,
		smtp: { host: smtp.hostname, port: Number(smtp.port), secure: smtp.protocol === "smtps:" },
		user: box.username,
		secret,
		address: box.address,
		ehlo: new URL(env.PUBLIC_URL).hostname,
		keepsSent: auth !== "password" && (signInOf(env, auth)?.place.keepsSent ?? false),
	});
}

/**
 * The mailbox's mail server for one piece of work: the password or token is opened here, for that work, and kept nowhere. An agent
 * inbox gets its landing server as the inbox sees it (src/gate/view.ts): its folder, its address, and only the mail the gate stamped.
 */
async function serverOf(env: Env, box: Login): Promise<Opened> {
	const server = await protocolOf(env, box);
	if (box.viaId) return { server: gateView(server, { id: box.id, address: box.address, name: box.name, folderId: box.folderId }, await gateKey(env.TOKEN_KEY), carrierOf(env, box)), room: UNBOUNDED };
	return marking(server, trustOf(new URL(box.sessionUrl).hostname, env.TRUSTED_AUTHSERV_IDS), CHECKS_AT_ONCE[box.kind]);
}

/** Runs `work` on the mailbox's mail server and ends what it opened, however the work ended. `room`: see `Room`. */
export async function withServer<T>(env: Env, box: Login, work: (server: MailServer, room: Room) => Promise<T>): Promise<T> {
	const { server, room } = await serverOf(env, box);
	try {
		return await work(server, room);
	} finally {
		await server.close().catch(() => undefined);
	}
}

/** What a reconnect mark is made against: the row whose login was refused, as the work last held it. */
export type Refused = Pick<Mailbox, "serverId" | "authRevision" | "secretEnc">;

/**
 * Marks the mailbox whose login was refused to be connected again: itself, or the landing mailbox of an agent inbox, so every
 * inbox that lands there stops with it. Only while D1 still holds the connection and the sealed secret that was refused, so a
 * reconnect, or a token refresh by another call, in between stays healthy. `box.secretEnc` is the bundle the work last held
 * (`withServer` keeps it current). Whether the mark changed: false when the mailbox already had it.
 */
export async function markMailbox(db: D1Database, box: Refused): Promise<boolean> {
	return (await db.prepare("UPDATE mailbox SET error = 'reconnect' WHERE id = ?1 AND auth_revision = ?2 AND secret_enc = ?3 AND error IS NULL RETURNING id").bind(box.serverId, box.authRevision, box.secretEnc).first()) !== null;
}
