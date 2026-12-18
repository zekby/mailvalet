// The door of a `resend` domain: the person's own Resend account receives its mail and posts a signed webhook here (Standard
// Webhooks, the secret Resend gave when the domain was set, src/domains/setup.ts). Nothing in the webhook is taken as it came: the
// mail is fetched again from Resend's API with the domain's key, its raw bytes downloaded, and it goes only to the envelope's
// recipients (`received_for`) on this domain, never to a To header. Without the raw bytes or the recipients nothing is delivered
// and Resend tries the webhook again. Resend took the mail before the gate saw it, so a mail turned away is not bounced.
import { Webhook } from "standardwebhooks";
import * as z from "zod";
import { bytesWithin, textWithin } from "../../core/bounded.ts";
import type { Env } from "../../core/env.ts";
import { openProvider } from "../../domains/config.ts";
import { domainOf } from "../../domains/names.ts";
import { answerOf as resendAnswer, clientOf, ProviderError } from "../../domains/resend.ts";
import { baseOf } from "../address.ts";
import { DKIM_CHECK } from "../inbound.ts";
import { GATE_BYTES_MAX } from "../limits.ts";
import { type Opener, type Received, receive } from "../receive.ts";
import { answerOf, LATER, said, TAKEN } from "./answer.ts";

const PAYLOAD_BYTES = 256 * 1024;
const RECIPIENTS_MAX = 50;
const DOWNLOAD_MS = 30_000;
const ID = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const EVENT = z.object({ type: z.string().max(100), data: z.object({ email_id: ID }).loose().optional() });
const RECEIVED = z.object({ id: ID, received_for: z.array(z.string().max(320)).max(RECIPIENTS_MAX), raw: z.object({ download_url: z.url({ protocol: /^https$/ }).max(4000) }).nullable().optional() });

/** A mail as Resend keeps it: its bytes (null when larger than the gate takes) and its envelope's recipients. */
type Fetched = { bytes: Uint8Array | null; recipients: string[] };

/** The mail of a webhook, from Resend's API and its download link; null when it is not there (yet), or Resend did not answer. */
async function fetched(key: string, emailId: string): Promise<Fetched | null> {
	let mail: z.infer<typeof RECEIVED>;
	try {
		mail = resendAnswer(await clientOf(key).emails.receiving.get(emailId), RECEIVED);
	} catch (error) {
		if (error instanceof ProviderError) return null;
		throw error;
	}
	if (mail.id !== emailId || !mail.raw) return null;
	const download = await fetch(mail.raw.download_url, { signal: AbortSignal.timeout(DOWNLOAD_MS) }).catch(() => null);
	if (!download?.ok) return null;
	return { bytes: await bytesWithin(download, GATE_BYTES_MAX), recipients: mail.received_for };
}

/** The webhook's headers as Standard Webhooks names them; Resend sends them under Svix's names. */
const signedHeaders = (headers: Headers): Record<string, string> =>
	Object.fromEntries(["id", "timestamp", "signature"].map((part) => [`webhook-${part}`, headers.get(`svix-${part}`) ?? headers.get(`webhook-${part}`) ?? ""]));

export async function resendDoor(env: Env, domainId: string, request: Request, now: number, opener?: Opener): Promise<Response> {
	const row = await env.DB.prepare("SELECT name, provider, config_enc AS sealed FROM inbox_domain WHERE id = ?1").bind(domainId).first<{ name: string; provider: string; sealed: string | null }>();
	const config = row?.provider === "resend" ? await openProvider(env, domainId, row.sealed) : null;
	if (!row || config?.kind !== "resend") return said(404, "no_resend");
	const payload = await textWithin(request, PAYLOAD_BYTES);
	if (payload === null) return said(413, "too_large");
	let signed: unknown;
	try {
		signed = new Webhook(config.webhookSecret).verify(payload, signedHeaders(request.headers));
	} catch {
		return said(401, "unsigned");
	}
	const event = EVENT.safeParse(signed);
	if (!event.success) return said(400, "shape");
	if (event.data.type !== "email.received" || !event.data.data) return said(TAKEN, "ignored");
	const mail = await fetched(config.key, event.data.data.email_id);
	if (!mail) return said(LATER, "not_fetched");
	const recipients = [...new Set(mail.recipients.flatMap((one) => baseOf(one) ?? []))].filter((one) => domainOf(one) === row.name);
	const door = { kind: "resend", domainId } as const;
	const received: Received[] = [];
	for (const to of recipients) {
		received.push(await receive(env, { to, raw: mail.bytes ?? new Uint8Array(0), size: mail.bytes?.byteLength ?? GATE_BYTES_MAX + 1, door, sender: DKIM_CHECK }, now, opener));
	}
	// Only a later try is told back: Resend sends the webhook again. A mail turned away stays turned away.
	const later = answerOf(received);
	return later.status === LATER ? later : said(TAKEN, "done");
}
