// What comes in at the gate's doors (README.md, Doors), and what the gate makes of a mail before it writes it: whether the door may
// deliver to the inbox at all, who the sender is, and the mail with the gate's stamp on top. receive.ts runs the rest.
import { maySignIn } from "../auth/allow.ts";
import { streamWithin } from "../core/bounded.ts";
import type { Env } from "../core/env.ts";
import { type Binding, bindingApart, type Hold, HOLD_COLUMNS, HOLD_JOIN, mayHold } from "../domains/hold.ts";
import { domainOf } from "../domains/names.ts";
import type { Verdict } from "../mail/dkim.ts";
import { addressesIn, bytesOfLatin1, headersOf, latin1, withoutHeader } from "../mail/headers.ts";
import type { Header } from "../mail/model.ts";
import { senderVerified } from "../mail/verified.ts";
import { type Mailbox, mailboxColumns } from "../mailboxes/store.ts";
import { baseOf } from "./address.ts";
import { bodyDigest, STAMP, signedLines, stampLine } from "./stamp.ts";

/**
 * The way a mail came in. `cloudflare`: this copy's own Email Routing (src/index.ts `email`), for shared domains and `cloudflare`
 * own domains. `relay`, `resend`: one own domain's relay Worker or Resend account (doors/). `mta`: this copy's own MTA, for `mta`
 * own domains (doors/mta.ts).
 */
export type Door = { kind: "cloudflare" } | { kind: "relay" | "resend"; domainId: string } | { kind: "mta" };

/**
 * How the gate knows who sent a mail. `checkedBy`: the door's receiving server wrote Authentication-Results on top under one of
 * these ids and takes out any that claims them (RFC 8601 5). `dkim`: the door hands over the bytes as they were sent, and the gate
 * checks DKIM and DMARC itself (src/mail/dkim.ts).
 */
export type SenderCheck = { checkedBy: readonly string[] } | { dkim: true };

/** Cloudflare Email Routing writes its Authentication-Results on top before the Worker runs. */
export const CLOUDFLARE_CHECK: SenderCheck = { checkedBy: ["mx.cloudflare.net"] };
export const DKIM_CHECK: SenderCheck = { dkim: true };

export type Inbound = { to: string; raw: ReadableStream<Uint8Array> | Uint8Array; size: number; door: Door; sender: SenderCheck };

/** Whether the door may deliver to an inbox of this binding: each door only to the domains it is the provider of. */
export function opens(door: Door, binding: Binding): boolean {
	if (door.kind === "cloudflare") return binding.shared !== null || binding.domainProvider === "cloudflare";
	if (binding.shared !== null) return false;
	if (door.kind === "mta") return binding.domainProvider === "mta";
	return binding.domainId === door.domainId && binding.domainProvider === door.kind;
}

export type Row = Mailbox & { accept: string; owner: string };
export type Found = { inbox: Row; binding: Binding; hold: Hold };

/** The inbox `to` names, when it holds now and the door may deliver to it; null for no such address. */
export async function inboxAt(env: Env, to: string, door: Door): Promise<Found | null> {
	const address = baseOf(to);
	if (!address) return null;
	const found = await env.DB.prepare(
		`SELECT ${mailboxColumns("m")}, m.accept, u.email AS owner, ${HOLD_COLUMNS} FROM mailbox_seen m JOIN "user" u ON u.id = m.user_id ${HOLD_JOIN("m")} WHERE m.via_id IS NOT NULL AND m.address = ?1`,
	)
		.bind(address)
		.first<Row & Binding>();
	if (!found) return null;
	const [inbox, binding] = bindingApart(found);
	const hold = mayHold(env, inbox, binding);
	if (!inbox.viaId || !maySignIn(env, inbox.owner) || !hold || !opens(door, binding)) return null;
	return { inbox, binding, hold };
}

export async function bytesOf(inbound: Inbound, max: number): Promise<Uint8Array | null> {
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

/** Whether the sender passed DMARC for the one From address, as the door's check says. `verdict`: the gate's own, for `dkim`. */
function verifiedBy(check: SenderCheck, verdict: Verdict | null, headers: readonly Header[], from: readonly string[]): boolean {
	if ("checkedBy" in check) return senderVerified(headers, from, check.checkedBy);
	const [one] = from;
	return verdict?.dmarc === "pass" && from.length === 1 && one !== undefined && domainOf(one) === verdict.domain;
}

export type Stamped = { bytes: Uint8Array; from: string[]; verified: boolean; identity: string };

/**
 * The mail as the gate writes it: any stamp that came with it taken out, the gate's own on top. `identity` is what makes it this
 * mail each time it is handed over: the sender's own headers (SIGNED, Message-ID or none) and the body's digest.
 */
export async function stamped(
	key: CryptoKey,
	inboxId: string,
	bytes: Uint8Array,
	end: { head: number; body: number },
	now: number,
	check: SenderCheck,
	verdict: Verdict | null,
): Promise<Stamped> {
	const block = withoutHeader(latin1(bytes.subarray(0, end.head)), STAMP);
	const headers = headersOf(block);
	const named = (name: string) => headers.filter((header) => header.name.trim().toLowerCase() === name);
	const from = named("from").flatMap((header) => addressesIn(header.value));
	const verified = verifiedBy(check, verdict, headers, from);
	const body = bodyDigest(bytes.subarray(end.body));
	const line = await stampLine(key, { inbox: inboxId, at: now, dmarc: verified, body }, headers);
	const identity = [body, ...signedLines(headers)].join("\n");
	return { bytes: joined(bytesOfLatin1(`${line}\r\n${block}`), bytes.subarray(end.head)), from, verified, identity };
}
