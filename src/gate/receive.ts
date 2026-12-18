// The gate: one mail Cloudflare Email Routing hands this Worker (src/index.ts `email`). It is let into an agent inbox, stamped and
// written into the inbox's folder of its landing mailbox, turned away at SMTP, or handed back for a later try. Nothing of it is
// kept: a turned-away mail is counted, a delivered one is recorded by the new mail's id. A delivery is claimed in D1 before it is
// written, so the same mail handed over again, or twice at once, is written once; the claims are what the inbox took this hour.
import { maySignIn } from "../auth/allow.ts";
import { streamWithin } from "../core/bounded.ts";
import { macOf } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { notSetUp } from "../core/setup.ts";
import { type Binding, bindingApart, HOLD_COLUMNS, HOLD_JOIN, mayHold } from "../domains/hold.ts";
import { domainOf } from "../domains/names.ts";
import { mayTry, mayTryAll } from "../guards/attempts.ts";
import { addressesIn, blockEnd, bytesOfLatin1, headersOf, latin1, withoutHeader } from "../mail/headers.ts";
import { type MailServer, MailServerError } from "../mail/server.ts";
import { senderVerified } from "../mail/verified.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { type Mailbox, mailboxColumns, withServer } from "../mailboxes/store.ts";
import { acceptOf, admits, GATE_AN_HOUR } from "./accept.ts";
import { baseOf, folderNameOf } from "./address.ts";
import { claimOf, release, settle, turnedAwayKey } from "./claim.ts";
import { GATE_BYTES_MAX, HEADER_BYTES_MAX } from "./limits.ts";
import { bodyDigest, gateKey, STAMP, signedLines, stampLine } from "./stamp.ts";

/** The receiving server whose Authentication-Results the gate trusts: Cloudflare writes it on top before the Worker runs. */
const CLOUDFLARE = ["mx.cloudflare.net"];
/**
 * Mails handed over an hour, let in or not, counted before a mail is read so a flood waits: to one inbox, to all of one person's
 * inboxes, and to one domain's. What an inbox takes is counted apart, only for mail it lets in (`perHour`).
 */
const FLOODS = [
	{ of: (inbox: Row) => `gate-try:${inbox.id}`, max: 2000 },
	{ of: (inbox: Row) => `gate-person:${inbox.userId}`, max: 5000 },
	{ of: (inbox: Row) => `gate-domain:${domainOf(inbox.address)}`, max: 10_000 },
];
const COUNT_ONLY = Number.MAX_SAFE_INTEGER;

const NO_SUCH = "No such address.";
const PAUSED = "This address takes no mail now.";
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
type Found = Row & Binding;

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

/** The inbox's folder on its landing server, made again when it is gone; null if the inbox moved concurrently. */
async function folderOf(env: Env, server: MailServer, inbox: Row): Promise<string | null> {
	const { folders } = await server.shape();
	if (inbox.folderId && folders.some((folder) => folder.id === inbox.folderId)) return inbox.folderId;
	const name = folderNameOf(inbox.address, inbox.id);
	const id = folders.find((folder) => folder.name === name)?.id ?? (await server.makeFolder(name));
	const kept = await env.DB.prepare("UPDATE mailbox SET folder_id = ?2 WHERE id = ?1 AND via_id = ?3 RETURNING folder_id")
		.bind(inbox.id, id, inbox.viaId)
		.first<string>("folder_id");
	return kept ?? null;
}

export async function receive(env: Env, inbound: Inbound, now: number, opener: Opener = withServer): Promise<Received> {
	if (notSetUp(env).length > 0) throw new Error("This copy of Mailvalet is not set up.");
	const started = Date.now();
	const address = baseOf(inbound.to);
	if (!address) return { reject: NO_SUCH };
	const found = await env.DB.prepare(
		`SELECT ${mailboxColumns("m")}, m.accept, u.email AS owner, ${HOLD_COLUMNS} FROM mailbox_seen m JOIN "user" u ON u.id = m.user_id ${HOLD_JOIN("m")} WHERE m.via_id IS NOT NULL AND m.address = ?1`,
	)
		.bind(address)
		.first<Found>();
	if (!found) return { reject: NO_SUCH };
	const [inbox, binding] = bindingApart(found);
	const hold = mayHold(env, inbox, binding);
	if (!inbox.viaId || !maySignIn(env, inbox.owner) || !hold) return { reject: NO_SUCH };
	const counted = async <R extends Received>(answer: R): Promise<R> => {
		await mayTry(env.DB, turnedAwayKey(inbox.id), COUNT_ONLY, now);
		return answer;
	};
	if (hold.paused) return counted({ reject: PAUSED });
	if (!(await mayTryAll(env.DB, FLOODS.map((flood) => ({ key: flood.of(inbox), max: flood.max })), now))) return counted({ retry: BUSY });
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
	let id: string | null;
	try {
		id = await opener(env, landing, async (server) => {
			const folder = await folderOf(env, server, inbox);
			if (!folder) return null;
			return server.deliver(folder, mail.bytes, false);
		});
	} catch (error) {
		// A refusal wrote nothing, so the claim goes. An answer that never came, or a failure of ours, may have written the mail: the
		// claim stays pending (claim.ts), so it is not written twice.
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault !== "unreachable") await release(env.DB, deliveryKey);
		if (error.fault === "refused") await needsReconnect(env, landing, now);
		return { retry: LANDING_DOWN };
	}
	if (id === null) {
		await release(env.DB, deliveryKey);
		return { retry: LANDING_DOWN };
	}
	await settle(env.DB, inbox, deliveryKey, id, now, started);
	return { mail: id };
}
