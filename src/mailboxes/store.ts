// Connected mailboxes (`mailbox` in migrations/0000_init.sql) and agent inboxes (migrations/0002_addresses.sql, src/gate/), read
// through `mailbox_seen`. What each agent may do with them: src/grants/.
import { open, randomId, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { count } from "../core/metrics.ts";
import { carrierOf } from "../gate/carriers/carrier.ts";
import { gateKey } from "../gate/stamp.ts";
import { gateView } from "../gate/view.ts";
import type { Secret, SmtpServer } from "../imap/login.ts";
import { basicAuth } from "../jmap/client.ts";
import { jmapServer } from "../jmap/server.ts";
import { addressesOf, type MailHead } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";
import { senderVerified, trustOf } from "../mail/verified.ts";
import { MAILBOXES_MAX } from "./limits.ts";
import { signInOf } from "./oauth/places.ts";
import { tokenSource } from "./oauth/tokens.ts";
import type { MailboxAuth } from "./providers.ts";

export type Mailbox = {
	id: string;
	userId: string;
	address: string;
	name: string;
	kind: "jmap" | "imap";
	/** The JMAP session resource, or `imaps://host` of an IMAP mailbox. */
	sessionUrl: string;
	apiUrl: string;
	downloadUrl: string;
	accountId: string;
	/** An IMAP mailbox's sending server: `smtps://host:465`, or `smtp://host:587` with STARTTLS. */
	smtpUrl: string | null;
	username: string;
	/** `password`: an app password, sealed. Else the provider it signs in at, and the sealed bundle of its tokens (src/mailboxes/oauth/tokens.ts). */
	auth: MailboxAuth;
	secretEnc: string;
	/** Changes each time the person connects the mailbox, and only then. */
	authRevision: string;
	/** `reconnect`: the mail server stopped taking the password or sign-in. */
	error: string | null;
	createdAt: number;
	/** The row whose sealed password opens this mailbox's mail: its own, or an agent inbox's landing mailbox. */
	serverId: string;
	/** Of an agent inbox: its landing mailbox, and the folder there its mail is written into. Null for a connected mailbox. */
	viaId: string | null;
	folderId: string | null;
};

/** A Mailbox's columns, read from `table`, an alias of `mailbox_seen`. */
export const mailboxColumns = (table: string): string =>
	`${table}.id, ${table}.user_id AS userId, ${table}.address, ${table}.name, ${table}.kind, ${table}.smtp_url AS smtpUrl, ${table}.session_url AS sessionUrl, ${table}.api_url AS apiUrl, ${table}.download_url AS downloadUrl,
	${table}.account_id AS accountId, ${table}.username, ${table}.auth, ${table}.secret_enc AS secretEnc, ${table}.auth_revision AS authRevision, ${table}.error, ${table}.created_at AS createdAt,
	${table}.server_id AS serverId, ${table}.via_id AS viaId, ${table}.folder_id AS folderId`;

const ID_BYTES = 12;

export async function mailboxesOf(db: D1Database, userId: string): Promise<Mailbox[]> {
	const { results } = await db.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.user_id = ?1 ORDER BY m.address`).bind(userId).all<Mailbox>();
	return results;
}

export async function mailboxOf(db: D1Database, userId: string, id: string): Promise<Mailbox | null> {
	return db.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.user_id = ?1 AND m.id = ?2`).bind(userId, id).first<Mailbox>();
}

/**
 * `secret`: the app password, or the JSON token bundle of a mailbox that signs in at `auth`. `replaces`: the person's mailbox of
 * the same address this login takes over, whatever server or login it had.
 */
export type NewMailbox = { userId: string; address: string; name: string; username: string; secret: string; auth?: MailboxAuth; replaces?: string | null };

/** Where a mailbox's mail server is, as connecting found it. */
export type Place = { kind: "jmap"; sessionUrl: string; apiUrl: string; downloadUrl: string; accountId: string } | { kind: "imap"; imapHost: string; smtp: SmtpServer };

const smtpUrl = (smtp: SmtpServer): string => `${smtp.secure ? "smtps" : "smtp"}://${smtp.host}:${smtp.port}`;

const MOVED = "The mailbox was connected again with another login, so this draft is no longer sent from it.";

/**
 * Moves the person's connected mailbox `id` of the same address to a new login, keeping its id and grants. What named the old
 * server's mail goes with it, for the mailbox and the agent inboxes that land in it: the watcher's cursors, the drafts record, the
 * sends that wait (declined) and the file links (a new grant revision, src/mail/files.ts), so no id of the old server opens a mail
 * of the new one. Null when it is gone or no longer this address.
 */
async function moveMailbox(env: Env, id: string, box: NewMailbox, place: Place, now: number): Promise<string | null> {
	const jmap = place.kind === "jmap" ? place : null;
	const sessionUrl = place.kind === "jmap" ? place.sessionUrl : `imaps://${place.imapHost}`;
	const secretEnc = await seal(await tokenKey(env.TOKEN_KEY), box.secret, id);
	const revision = randomId(ID_BYTES);
	// Each step after the move runs only where the move happened: the new revision is there.
	const moved = "EXISTS (SELECT 1 FROM mailbox WHERE id = ?1 AND auth_revision = ?2)";
	const served = "mailbox_id IN (SELECT id FROM mailbox WHERE id = ?1 OR via_id = ?1)";
	const [kept] = await env.DB.batch<{ id: string }>([
		env.DB.prepare(
			`UPDATE mailbox SET name = ?4, kind = ?5, session_url = ?6, api_url = ?7, download_url = ?8, account_id = ?9, smtp_url = ?10, username = ?11, secret_enc = ?12, auth = ?13, auth_revision = ?14, error = NULL
			 WHERE id = ?1 AND user_id = ?2 AND address = ?3 AND via_id IS NULL RETURNING id`,
		).bind(id, box.userId, box.address, box.name, place.kind, sessionUrl, jmap?.apiUrl ?? "", jmap?.downloadUrl ?? "", jmap?.accountId ?? "", place.kind === "imap" ? smtpUrl(place.smtp) : null, box.username, secretEnc, box.auth ?? "password", revision),
		env.DB.prepare(`UPDATE "grant" SET revision = lower(hex(randomblob(${ID_BYTES}))) WHERE ${served} AND ${moved}`).bind(id, revision),
		env.DB.prepare(`DELETE FROM watch WHERE ${served} AND ${moved}`).bind(id, revision),
		env.DB.prepare(`DELETE FROM draft WHERE ${served} AND ${moved}`).bind(id, revision),
		env.DB.prepare(`UPDATE ask SET state = 'declined', reason = ?3, decided_at = ?4 WHERE ${served} AND state = 'waiting' AND ${moved}`).bind(id, revision, MOVED, now),
	]);
	return kept?.results[0]?.id ?? null;
}

/** `too_many`: the person already has MAILBOXES_MAX mailboxes. `taken`: the login is another of the person's mailboxes than the one it `replaces`. */
export type Saved = { id: string } | { error: "too_many" | "taken" };

/**
 * Connecting the same login again keeps the mailbox's id and grants, takes the new secret and way of signing in, and clears its
 * error; so does a login that `replaces` a mailbox, when no mailbox of the person has this login yet. A login that `replaces` one
 * mailbox but is another of the person's changes neither. A mailbox replaced that is gone by then is connected as a new one. The
 * secret is sealed to the id.
 */
export async function saveMailbox(env: Env, box: NewMailbox, place: Place, now: number): Promise<Saved> {
	const jmap = place.kind === "jmap" ? place : null;
	const sessionUrl = place.kind === "jmap" ? place.sessionUrl : `imaps://${place.imapHost}`;
	const known = await env.DB.prepare("SELECT id FROM mailbox WHERE user_id = ?1 AND session_url = ?2 AND username = ?3").bind(box.userId, sessionUrl, box.username).first<string>("id");
	if (known && box.replaces && known !== box.replaces) return { error: "taken" };
	const moved = !known && box.replaces ? await moveMailbox(env, box.replaces, box, place, now) : null;
	if (moved) return { id: moved };
	const id = known ?? randomId(ID_BYTES);
	const secretEnc = await seal(await tokenKey(env.TOKEN_KEY), box.secret, id);
	const saved = await env.DB.prepare(
		`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, kind, smtp_url, auth, auth_revision)
		 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?14, ?15, ?16, ?17 WHERE ?12 = 1 OR (SELECT count(*) FROM mailbox WHERE user_id = ?2 AND via_id IS NULL) < ?13
		 ON CONFLICT (user_id, session_url, username) DO UPDATE SET address = ?3, name = ?4, api_url = ?6, download_url = ?7, account_id = ?8, secret_enc = ?10, smtp_url = ?15, auth = ?16, auth_revision = ?17, error = NULL
		 WHERE mailbox.id = ?1 RETURNING id`,
	)
		.bind(id, box.userId, box.address, box.name, sessionUrl, jmap?.apiUrl ?? "", jmap?.downloadUrl ?? "", jmap?.accountId ?? "", box.username, secretEnc, now, known ? 1 : 0, MAILBOXES_MAX, place.kind, place.kind === "imap" ? smtpUrl(place.smtp) : null, box.auth ?? "password", randomId(ID_BYTES))
		.first<string>("id");
	if (saved && !known) count(env, { event: "mailbox_connected", protocol: place.kind, auth: box.auth ?? "password" });
	return saved ? { id: saved } : { error: "too_many" };
}

export type Removed = Pick<Mailbox, "id" | "auth" | "username" | "secretEnc">;

/**
 * Removes the mailbox with its grants, drafts record and waiting sends, and the agent inboxes that land in it (cascade), and
 * answers what its sign-in was. An agent inbox holds no sign-in of its own.
 */
export async function removeMailbox(db: D1Database, userId: string, id: string): Promise<Removed | null> {
	return db.prepare("DELETE FROM mailbox WHERE id = ?1 AND user_id = ?2 RETURNING id, auth, username, secret_enc AS secretEnc").bind(id, userId).first<Removed>();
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

type Login = Pick<Mailbox, "id" | "kind" | "address" | "name" | "sessionUrl" | "apiUrl" | "downloadUrl" | "accountId" | "smtpUrl" | "username" | "auth" | "secretEnc" | "authRevision" | "serverId" | "viaId" | "folderId">;

const IMAPS_PORT = 993;

/**
 * The server, with every mail it reads marked by whether this mailbox's own server checked its sender. The mark is made here
 * because here is where it is known whose results count: the host signed in at and its configured authserv-ids.
 */
function marking(server: MailServer, trusted: readonly string[]): MailServer {
	const marked = <M extends MailHead>(mail: M): M => ({ ...mail, verified: senderVerified(mail.headers, addressesOf(mail.from), trusted) });
	return {
		shape: () => server.shape(),
		counts: () => server.counts(),
		search: async (query) => {
			const found = await server.search(query);
			return { ...found, mails: found.mails.map(marked) };
		},
		heads: async (ids, withHeaders) => (await server.heads(ids, withHeaders)).map(marked),
		fulls: async (ids, withHeaders, withHtml) => (await server.fulls(ids, withHeaders, withHtml)).map(marked),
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
async function serverOf(env: Env, box: Login): Promise<MailServer> {
	const server = await protocolOf(env, box);
	if (box.viaId) return gateView(server, { id: box.id, address: box.address, name: box.name, folderId: box.folderId }, await gateKey(env.TOKEN_KEY), carrierOf(env, box));
	return marking(server, trustOf(new URL(box.sessionUrl).hostname, env.TRUSTED_AUTHSERV_IDS));
}

/** Runs `work` on the mailbox's mail server and ends what it opened, however the work ended. */
export async function withServer<T>(env: Env, box: Login, work: (server: MailServer) => Promise<T>): Promise<T> {
	const server = await serverOf(env, box);
	try {
		return await work(server);
	} finally {
		await server.close().catch(() => undefined);
	}
}
