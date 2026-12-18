// The gate: one mail Cloudflare Email Routing hands this Worker (src/index.ts `email`). It is let into an agent inbox, stamped and
// written into the inbox's folder of its landing mailbox, turned away at SMTP, or handed back for a later try. Nothing of it is
// kept: a turned-away mail is counted, a delivered one is recorded by the new mail's id. A delivery is claimed in D1 before it is
// written, so the same mail handed over again, or twice at once, is written once; the claims are what the inbox took this hour.
import { maySignIn } from "../auth/allow.ts";
import { streamWithin } from "../core/bounded.ts";
import { macOf } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { notSetUp } from "../core/setup.ts";
import { HOUR_SECONDS, mayTry } from "../guards/attempts.ts";
import { addressesIn, blockEnd, bytesOfLatin1, headersOf, latin1, withoutHeader } from "../mail/headers.ts";
import { type MailServer, MailServerError } from "../mail/server.ts";
import { senderVerified } from "../mail/verified.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { type Mailbox, mailboxColumns, withServer } from "../mailboxes/store.ts";
import { rememberCall } from "../mcp/activity.ts";
import { acceptOf, admits, GATE_AN_HOUR } from "./accept.ts";
import { baseOf, folderNameOf } from "./address.ts";
import { mayHold } from "./domains.ts";
import { GATE_BYTES_MAX, HEADER_BYTES_MAX } from "./limits.ts";
import { bodyDigest, gateKey, STAMP, signedLines, stampLine } from "./stamp.ts";

/** The receiving server whose Authentication-Results the gate trusts: Cloudflare writes it on top before the Worker runs. */
const CLOUDFLARE = ["mx.cloudflare.net"];
/** How the activity record names the gate and what it did. */
export const GATE_CLIENT = "gate";
export const DELIVERED = "mail.delivered";
/** The counter of mails an inbox turned away, by hour (src/guards/attempts.ts). */
export const turnedAwayKey = (inboxId: string): string => `gate-turned-away:${inboxId}`;
/** The counter of every mail handed to one inbox, let in or not, by hour: it stops a flood before it is read. */
const triesKey = (inboxId: string): string => `gate-try:${inboxId}`;
/** Mails handed to one inbox an hour, let in or not. What the inbox takes is counted apart, only for mail it lets in (`perHour`). */
const TRIES_AN_HOUR = 2000;
const COUNT_ONLY = Number.MAX_SAFE_INTEGER;
/** A claim whose write did not finish is another try's after this long: until then the write may still land. */
const PENDING_SECONDS = 15 * 60;

const NO_SUCH = "No such address.";
const TOO_LARGE = `This address takes mail of up to ${GATE_BYTES_MAX} bytes.`;
const HEADERS_TOO_LARGE = `This address takes mail with headers of up to ${HEADER_BYTES_MAX} bytes.`;
const BUSY = "This address takes no more mail this hour. Try again later.";
const NOT_TAKEN = "This address does not take mail from this sender.";
const NOT_READY = "This address is being set up. Try again later.";
const IN_FLIGHT = "This mail is being delivered. Try again later.";
const LANDING_DOWN = "This address cannot take mail now. Try again later.";

export type Inbound = { to: string; raw: ReadableStream<Uint8Array> | Uint8Array; size: number };
/** `reject`: turned away for good. `retry`: not now, the sender tries again later. `mail`: the id of the written mail. */
export type Received = { reject: string } | { retry: string } | { mail: string };
/** Runs work on a mailbox's server: withServer, or a stand-in in tests. */
export type Opener = <T>(env: Env, box: Mailbox, work: (server: MailServer) => Promise<T>) => Promise<T>;

type Row = Mailbox & { accept: string; owner: string };

async function bytesOf(inbound: Inbound, max: number): Promise<Uint8Array | null> {
	if (inbound.raw instanceof Uint8Array) return inbound.raw.byteLength > max ? null : inbound.raw;
	return streamWithin(inbound.raw, max, inbound.size);
}

function joined(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.byteLength;
	}
	return out;
}

type Stamped = { bytes: Uint8Array; from: string[]; verified: boolean; identity: string };

/**
 * The mail as the gate writes it: any stamp that came with it taken out, the gate's own on top. `identity` is what makes it this
 * mail each time it is handed over: the sender's own headers (SIGNED, Message-ID or none) and the body's digest.
 */
async function stamped(key: CryptoKey, inboxId: string, bytes: Uint8Array, end: { head: number; body: number }, now: number): Promise<Stamped> {
	const block = withoutHeader(latin1(bytes.subarray(0, end.head)), STAMP);
	const headers = headersOf(block);
	const named = (name: string) => headers.filter((header) => header.name.trim().toLowerCase() === name);
	const from = named("from").flatMap((header) => addressesIn(header.value));
	const verified = senderVerified(headers, from, CLOUDFLARE);
	const body = bodyDigest(bytes.subarray(end.body));
	const line = await stampLine(key, { inbox: inboxId, at: now, dmarc: verified, body }, headers);
	const identity = [body, ...signedLines(headers)].join("\n");
	return { bytes: joined(bytesOfLatin1(`${line}\r\n${block}`), bytes.subarray(end.head)), from, verified, identity };
}

/** The inbox's folder on its landing server, made again when it is gone. */
async function folderOf(env: Env, server: MailServer, inbox: Row): Promise<string> {
	const { folders } = await server.shape();
	if (inbox.folderId && folders.some((folder) => folder.id === inbox.folderId)) return inbox.folderId;
	const name = folderNameOf(inbox.address, inbox.id);
	const id = folders.find((folder) => folder.name === name)?.id ?? (await server.makeFolder(name));
	await env.DB.prepare("UPDATE mailbox SET folder_id = ?2 WHERE id = ?1").bind(inbox.id, id).run();
	return id;
}

/** `claimed`: this try writes the mail. `mail`: written before. `writing`: another try is writing it. `full`: the hour is taken. */
type Claim = { claimed: true } | { mail: string } | { writing: true } | { full: true };

/**
 * Claims the delivery in one statement: a new key while the inbox's other claims this hour are fewer than `perHour`, or a claim
 * whose write did not finish within PENDING_SECONDS. Of two tries at once only one claims. A claim given back (nothing written)
 * leaves the table, so only mail written, or perhaps written, counts toward the hour.
 */
async function claimOf(db: D1Database, key: string, inboxId: string, perHour: number, now: number): Promise<Claim> {
	const hour = now - (now % HOUR_SECONDS);
	const claimed = await db
		.prepare(
			`INSERT INTO gate_delivery (key, mailbox_id, state, mail_id, at)
			 SELECT ?1, ?2, 'pending', NULL, ?3
			 WHERE (SELECT count(*) FROM gate_delivery WHERE mailbox_id = ?2 AND at >= ?5 AND key <> ?1) < ?6
			 ON CONFLICT (key) DO UPDATE SET at = excluded.at WHERE gate_delivery.state = 'pending' AND gate_delivery.at <= ?3 - ?4 RETURNING key`,
		)
		.bind(key, inboxId, now, PENDING_SECONDS, hour, perHour)
		.first();
	if (claimed) return { claimed: true };
	const held = await db.prepare("SELECT state, mail_id FROM gate_delivery WHERE key = ?1").bind(key).first<{ state: string; mail_id: string | null }>();
	if (!held) return { full: true };
	return held.state === "done" && held.mail_id ? { mail: held.mail_id } : { writing: true };
}

/** Gives a claim back: nothing was written, so the next try writes the mail. */
const release = (db: D1Database, key: string): Promise<unknown> => db.prepare("DELETE FROM gate_delivery WHERE key = ?1 AND state = 'pending'").bind(key).run();

/**
 * After the write: the claim done, and the mail's id in the activity record. Neither fails the delivery, which already happened. A
 * claim left pending still stops the same mail for PENDING_SECONDS, and Cloudflare does not hand over a mail it saw delivered.
 */
async function settle(env: Env, inbox: Row, key: string, mail: string, now: number, started: number): Promise<void> {
	try {
		await env.DB.prepare("UPDATE gate_delivery SET state = 'done', mail_id = ?2 WHERE key = ?1").bind(key, mail).run();
	} catch (error) {
		logFailure("gate_claim_unsettled", error);
	}
	try {
		await rememberCall(env.DB, { userId: inbox.userId, clientId: GATE_CLIENT, mailboxId: inbox.id, tool: DELIVERED, outcome: "done", note: null, detail: { mails: [mail], count: 1 }, at: now, ms: Date.now() - started });
	} catch (error) {
		logFailure("gate_record_failed", error);
	}
}

export async function receive(env: Env, inbound: Inbound, now: number, opener: Opener = withServer): Promise<Received> {
	if (notSetUp(env).length > 0) throw new Error("This copy of Mailvalet is not set up.");
	const started = Date.now();
	const address = baseOf(inbound.to);
	if (!address) return { reject: NO_SUCH };
	const inbox = await env.DB.prepare(`SELECT ${mailboxColumns("m")}, m.accept, u.email AS owner FROM mailbox_seen m JOIN "user" u ON u.id = m.user_id WHERE m.via_id IS NOT NULL AND m.address = ?1`)
		.bind(address)
		.first<Row>();
	if (!inbox?.viaId || !maySignIn(env, inbox.owner) || !mayHold(env, inbox.address, inbox.owner)) return { reject: NO_SUCH };
	const counted = async <R extends Received>(answer: R): Promise<R> => {
		await mayTry(env.DB, turnedAwayKey(inbox.id), COUNT_ONLY, now);
		return answer;
	};
	// Every mail handed over counts here, so a flood waits before it is read. What the inbox takes (`perHour`) is its claims.
	if (!(await mayTry(env.DB, triesKey(inbox.id), TRIES_AN_HOUR, now))) return counted({ retry: BUSY });
	if (inbound.size > GATE_BYTES_MAX) return counted({ reject: TOO_LARGE });
	const accept = acceptOf(inbox.accept);
	if (!accept) return counted({ reject: NOT_TAKEN });
	// The inbox is being made: its folder is not there yet (src/gate/inboxes.ts).
	if (!inbox.folderId) return { retry: NOT_READY };
	const bytes = await bytesOf(inbound, GATE_BYTES_MAX);
	if (!bytes) return counted({ reject: TOO_LARGE });
	// The header block is split into headers before the sender is checked, so it is held to its own limit first.
	const end = blockEnd(bytes);
	if (end.head > HEADER_BYTES_MAX) return counted({ reject: HEADERS_TOO_LARGE });
	const key = await gateKey(env.TOKEN_KEY);
	const mail = await stamped(key, inbox.id, bytes, end, now);
	if (!admits(accept, mail.from, mail.verified)) return counted({ reject: NOT_TAKEN });
	const landing = await env.DB.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.id = ?1 AND m.via_id IS NULL`).bind(inbox.viaId).first<Mailbox>();
	if (!landing) throw new Error("An agent inbox without its landing mailbox.");
	if (landing.error) return { retry: LANDING_DOWN };
	const deliveryKey = await macOf(key, `delivery\n${inbox.id}\n${mail.identity}`);
	const claim = await claimOf(env.DB, deliveryKey, inbox.id, accept.perHour ?? GATE_AN_HOUR, now);
	if ("mail" in claim) return claim;
	if ("writing" in claim) return { retry: IN_FLIGHT };
	if ("full" in claim) return counted({ retry: BUSY });
	let id: string;
	try {
		id = await opener(env, landing, async (server) => server.deliver(await folderOf(env, server, inbox), mail.bytes, false));
	} catch (error) {
		// A refusal wrote nothing, so the claim goes. An answer that never came, or a failure of ours, may have written the mail: the
		// claim stays until PENDING_SECONDS, so it is not written twice.
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault !== "unreachable") await release(env.DB, deliveryKey);
		if (error.fault === "refused") await needsReconnect(env, landing, now);
		return { retry: LANDING_DOWN };
	}
	await settle(env, inbox, deliveryKey, id, now, started);
	return { mail: id };
}
