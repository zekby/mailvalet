// Setting how an own domain's inboxes send (README.md, Carriers): this copy's Cloudflare sending, the person's own SMTP server, or
// their Resend account. A login or key is tried before it is kept: an SMTP login signs in once at the exact host typed and sends
// nothing; a Resend key must reach the domain in that account, where sending is set on (and receiving only when Resend is also its
// provider). The test sends one mail to the person's own address.
import * as z from "zod";
import { randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { smtpLogin } from "../gate/carriers/smtp.ts";
import { transportOf } from "../gate/carriers/carrier.ts";
import { faultOf } from "../imap/fault.ts";
import type { SmtpLogin } from "../imap/smtp.ts";
import { MailServerError } from "../mail/server.ts";
import { type CarrierConfig, openProvider, RESEND_KEY, SMTP_PORTS, type SmtpConfig, sealCarrier } from "./config.ts";
import { type CarrierKind, type DomainProvider, domainName, inboxSending } from "./names.ts";
import { record, REVISION_BYTES } from "./operations.ts";
import { ProviderError, type ProviderFault, resendDomain } from "./resend.ts";

export const SENDING_BODY = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("cloudflare") }),
	z.object({
		kind: z.literal("smtp"),
		host: z.string().trim().min(4).max(253),
		port: z.union([z.literal(SMTP_PORTS[0]), z.literal(SMTP_PORTS[1])]),
		user: z.string().trim().min(1).max(320),
		password: z.string().min(1).max(1024),
	}),
	z.object({ kind: z.literal("resend"), key: z.string().trim().regex(RESEND_KEY).optional() }),
]);
export type SendingBody = z.output<typeof SENDING_BODY>;

export type SendingError = "not_found" | "not_cloudflare" | "bad_host" | "no_key" | "refused" | "unreachable" | ProviderFault;
/** `ready`: the domain's inboxes may send now (once it is proven). */
export type SendingSet = { ready: boolean } | { error: SendingError; said: string };

/** Signs in to an SMTP server once and sends nothing: `checkSending` of src/imap/smtp.ts, or a stand-in in tests. */
export type Probe = (login: SmtpLogin) => Promise<void>;
const probing: Probe = async (login) => (await import("../imap/smtp.ts")).checkSending(login);

type Domain = { id: string; name: string; provider: DomainProvider; carrier: CarrierKind; ownership: string; sending: string; sealed: string | null; carrierSealed: string | null };
const DOMAIN = "SELECT id, name, provider, carrier, ownership, sending, config_enc AS sealed, carrier_enc AS carrierSealed FROM inbox_domain WHERE id = ?1 AND user_id = ?2";
/** Sending as the person's own carrier left it, and as this copy's Cloudflare leaves it: ready with receiving, on a `cloudflare` domain. */
const STATE = `CASE WHEN sending = 'suspended' THEN 'suspended' WHEN ?4 <> 'cloudflare' THEN ?5 WHEN provider = 'cloudflare' AND receiving = 'ready' THEN 'ready' ELSE 'off' END`;

type Tried = { config: CarrierConfig | null; ready: boolean } | { error: SendingError; said: string };

async function smtpTried(env: Pick<Env, "PUBLIC_URL">, body: Extract<SendingBody, { kind: "smtp" }>, probe: Probe): Promise<Tried> {
	const host = domainName(body.host);
	if (!host) return { error: "bad_host", said: "Give the SMTP server's host name, like smtp.example.com." };
	const config: SmtpConfig = { kind: "smtp", host, port: body.port, user: body.user, password: body.password };
	try {
		await probe(smtpLogin(env, config));
	} catch (error) {
		const fault = faultOf(error);
		if (fault instanceof MailServerError && fault.fault === "refused") return { error: "refused", said: "The SMTP server did not take that login." };
		return { error: "unreachable", said: "The SMTP server did not answer over TLS on that port." };
	}
	return { config, ready: true };
}

async function resendTried(env: Pick<Env, "TOKEN_KEY">, row: Domain, body: Extract<SendingBody, { kind: "resend" }>): Promise<Tried> {
	const provider = await openProvider(env, row.id, row.sealed);
	const key = body.key ?? (provider?.kind === "resend" ? provider.key : null);
	if (!key) return { error: "no_key", said: "Give a Resend key for this domain." };
	try {
		const domain = await resendDomain(key, row.name, { receiving: row.provider === "resend" ? "enabled" : "disabled", sending: "enabled" });
		return { config: { kind: "resend", key, domainId: domain.id, records: domain.records }, ready: domain.sends };
	} catch (error) {
		if (error instanceof ProviderError) return { error: error.code, said: error.message };
		throw error;
	}
}

export async function setSending(env: Env, userId: string, id: string, body: SendingBody, now: number, probe: Probe = probing): Promise<SendingSet> {
	const row = await env.DB.prepare(DOMAIN).bind(id, userId).first<Domain>();
	if (!row) return { error: "not_found", said: "That is no longer here." };
	if (body.kind === "cloudflare" && row.provider !== "cloudflare") return { error: "not_cloudflare", said: "This copy's Cloudflare sends only for a domain whose mail comes through it." };
	const tried: Tried = body.kind === "smtp" ? await smtpTried(env, body, probe) : body.kind === "resend" ? await resendTried(env, row, body) : { config: null, ready: false };
	if ("error" in tried) return tried;
	const sealed = tried.config ? await sealCarrier(env, id, tried.config) : null;
	const set = await env.DB.prepare(`UPDATE inbox_domain SET carrier = ?4, carrier_enc = ?3, sending = ${STATE}, revision = ?6 WHERE id = ?1 AND user_id = ?2 RETURNING sending`)
		.bind(id, userId, sealed, body.kind, tried.ready ? "ready" : "off", randomId(REVISION_BYTES))
		.first<{ sending: string }>();
	await record(env.DB, id, "sending", body.kind, now);
	return { ready: set?.sending === "ready" };
}

/** Back to this copy's Cloudflare sending: the person's own login or key is forgotten. */
export async function dropSending(db: D1Database, userId: string, id: string, now: number): Promise<boolean> {
	const dropped = await db
		.prepare(`UPDATE inbox_domain SET carrier = ?4, carrier_enc = NULL, sending = ${STATE}, revision = ?3 WHERE id = ?1 AND user_id = ?2 RETURNING id`)
		.bind(id, userId, randomId(REVISION_BYTES), "cloudflare", "off")
		.first();
	if (dropped) await record(db, id, "sending", "removed", now);
	return dropped !== null;
}

export type Tested = { sent: true } | { error: "not_found" | "not_ready" | "failed"; said: string };

/** One mail through the domain's carrier to the person's own address, from its first inbox or `test@`. A send that works sets it ready. */
export async function testSending(env: Env, userId: string, to: string, id: string, now: number): Promise<Tested> {
	const row = await env.DB.prepare(DOMAIN).bind(id, userId).first<Domain>();
	if (!row) return { error: "not_found", said: "That is no longer here." };
	const transport = inboxSending(env) && row.ownership === "verified" && row.sending !== "suspended" ? await transportOf(env, { shared: false, domainId: id, carrier: row.carrier, sealed: row.carrierSealed }) : null;
	if (!transport) return { error: "not_ready", said: "This domain cannot send yet: prove it, then set how it sends." };
	const inbox = await env.DB.prepare("SELECT m.address FROM inbox_binding b JOIN mailbox m ON m.id = b.mailbox_id WHERE b.domain_id = ?1 ORDER BY m.address LIMIT 1").bind(id).first<{ address: string }>();
	const lines = [`This mail tests sending from ${row.name} through Mailvalet.`, "It worked: nothing else is needed."];
	try {
		await transport.send({ from: inbox?.address ?? `test@${row.name}`, to: [to], cc: [], bcc: [], subject: "Mailvalet sending test", text: lines.join("\n\n"), html: null, headers: { "Auto-Submitted": "auto-generated" }, files: [] });
	} catch (error) {
		await record(env.DB, id, "sending", "test_failed", now);
		return { error: "failed", said: error instanceof MailServerError ? error.message : "The carrier did not say whether the mail left." };
	}
	if (row.carrier !== "cloudflare" && row.carrierSealed !== null) {
		await env.DB.prepare("UPDATE inbox_domain SET sending = 'ready', revision = ?2 WHERE id = ?1 AND sending = 'off' AND carrier = ?3 AND carrier_enc = ?4")
			.bind(id, randomId(REVISION_BYTES), row.carrier, row.carrierSealed)
			.run();
	}
	await record(env.DB, id, "sending", "test_sent", now);
	return { sent: true };
}
