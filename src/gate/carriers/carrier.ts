// How an agent inbox sends (README.md): as the inbox's own address, never through the landing mailbox's server. The draft is read
// whole from Drafts as it is now, built once (message.ts) and handed to its domain's carrier: this copy's Cloudflare sending for a
// shared domain or a `cloudflare` one, the person's own SMTP server or Resend account for an own domain that set one. Then it is
// taken out of Drafts. It is not filed in the landing mailbox's Sent: that folder is the person's own, and a mail the gate did not
// stamp is no mail of the inbox. The activity record keeps the send. The carrier holds the last line of the sending caps
// (src/domains/names.ts): recipients a mail, and the day's recipients of a person's shared inboxes together.
import { randomId } from "../../core/crypto.ts";
import { DAY_SECONDS, type Env, nowSeconds } from "../../core/env.ts";
import { openCarrier } from "../../domains/config.ts";
import { type CarrierKind, inboxSending, OWN_RECIPIENTS_MAX, SHARED_RECIPIENTS_A_DAY, sharedDomains } from "../../domains/names.ts";
import { MailServerError, type MailServer, type Outgoing, type Sent } from "../../mail/server.ts";
import { cloudflareTransport } from "./cloudflare.ts";
import { gone, outboundOf, recipientsOf, tooMany, type Transport } from "./message.ts";
import { resendTransport } from "./resend.ts";
import { smtpTransport } from "./smtp.ts";

/** The one sending address an inbox's view names: the inbox's own. */
export const GATE_IDENTITY = "inbox";

export type Carrier = { send: (server: MailServer, out: Outgoing) => Promise<Sent> };

/** How one inbox sends now, from its binding and its domain. */
export type Route = { shared: boolean; domainId: string | null; carrier: CarrierKind; sealed: string | null };

const noCarrier = (): MailServerError => new MailServerError("method", "This agent inbox's domain sends no mail now.", "noCarrier");
const daySpent = (): MailServerError =>
	new MailServerError("method", `Your inboxes on shared domains wrote to ${SHARED_RECIPIENTS_A_DAY} recipients in the last 24 hours. Try again later.`, "sharedDayCap");

const CLAIM_BYTES = 12;

/**
 * Claims one shared-domain send slot for this person in the last 24 hours. Stored in `shared_send` apart from deletable inbox
 * rows, so removing a shared inbox and making another cannot reset the daily cap.
 */
async function claimSharedSend(db: D1Database, inboxId: string, now: number): Promise<string | null> {
	const id = randomId(CLAIM_BYTES);
	const claimed = await db
		.prepare(
			`INSERT INTO shared_send (id, user_id, at)
			 SELECT ?1, m.user_id, ?3 FROM mailbox m
			 WHERE m.id = ?2
			   AND (SELECT count(*) FROM shared_send WHERE user_id = m.user_id AND at > ?4) < ?5
			 RETURNING id`,
		)
		.bind(id, inboxId, now, now - DAY_SECONDS, SHARED_RECIPIENTS_A_DAY)
		.first<string>("id");
	return claimed ?? null;
}

const releaseSharedSend = (db: D1Database, id: string): Promise<unknown> => db.prepare("DELETE FROM shared_send WHERE id = ?1").bind(id).run();

/** The inbox's route now: a shared one only while its domain is shared, an own one only while its domain's sending is ready. */
async function routeOf(env: Pick<Env, "DB" | "INBOX_DOMAINS">, inboxId: string): Promise<Route | null> {
	const row = await env.DB.prepare(
		`SELECT hb.shared, hb.domain_id AS domainId, hd.carrier, hd.carrier_enc AS sealed, hd.sending
		 FROM inbox_binding hb LEFT JOIN inbox_domain hd ON hd.id = hb.domain_id WHERE hb.mailbox_id = ?1`,
	)
		.bind(inboxId)
		.first<{ shared: string | null; domainId: string | null; carrier: CarrierKind | null; sealed: string | null; sending: string | null }>();
	if (!row) return null;
	if (row.shared !== null) return sharedDomains(env).includes(row.shared) ? { shared: true, domainId: null, carrier: "cloudflare", sealed: null } : null;
	if (!row.domainId || !row.carrier || row.sending !== "ready") return null;
	return { shared: false, domainId: row.domainId, carrier: row.carrier, sealed: row.sealed };
}

/** The way out for a route; null when it has none on this copy (no MAIL_OUT, or settings that do not open). */
export async function transportOf(env: Env, route: Route): Promise<Transport | null> {
	if (route.carrier === "cloudflare") return env.MAIL_OUT ? cloudflareTransport(env.MAIL_OUT) : null;
	if (!route.domainId || !route.sealed) return null;
	const config = await openCarrier(env, route.domainId, route.sealed);
	if (config?.kind === "smtp" && route.carrier === "smtp") return smtpTransport(env, route.domainId, config, route.sealed);
	if (config?.kind === "resend" && route.carrier === "resend") return resendTransport(env, route.domainId, config.key, route.sealed);
	return null;
}

/** One inbox's carrier on this copy; null while INBOX_SENDING is off. Its domain's way out is read at each send. */
export function carrierOf(env: Env, inbox: { id: string; address: string }): Carrier | null {
	if (!inboxSending(env)) return null;
	return {
		send: async (server, outgoing) => {
			const route = await routeOf(env, inbox.id);
			const transport = route ? await transportOf(env, route) : null;
			if (!route || !transport) throw noCarrier();
			const [mail] = await server.fulls([outgoing.mailId], false, true);
			if (!mail) throw gone();
			const max = route.shared ? 1 : OWN_RECIPIENTS_MAX;
			if (recipientsOf(mail) > max) throw tooMany(max);
			const message = await outboundOf(server, inbox.address, mail);
			const claim = route.shared ? await claimSharedSend(env.DB, inbox.id, nowSeconds()) : null;
			if (route.shared && !claim) throw daySpent();
			let refused: string[];
			try {
				refused = await transport.send(message);
			} catch (error) {
				const failed = error instanceof MailServerError ? error : new MailServerError("unreachable", "The carrier did not say whether the mail left.");
				if (claim && failed.fault !== "unreachable") await releaseSharedSend(env.DB, claim);
				throw failed;
			}
			// The mail left. Taking the draft out only tidies: a failure here must not report the send as failed.
			await server.destroyMails([outgoing.mailId]).catch(() => undefined);
			return { refused };
		},
	};
}
