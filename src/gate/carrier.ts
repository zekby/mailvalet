// How an agent inbox sends: Cloudflare's `send_email` binding (MAIL_OUT), as the inbox's own address, never through the landing
// mailbox's server. The draft is read whole from Drafts as it is now and sent with its text, HTML and files, then taken out of
// Drafts. It is not filed in the landing mailbox's Sent: that folder is the person's own, and a mail the gate did not stamp is no
// mail of the inbox. The activity record keeps the send. Without MAIL_OUT, or with INBOX_SENDING off, an inbox's grant stops at
// `draft` (src/gate/scope.ts). The carrier holds the last line of the sending caps (src/domains/names.ts): recipients a mail, and
// the day's recipients of a person's shared inboxes together.
import { streamWithin } from "../core/bounded.ts";
import { randomId } from "../core/crypto.ts";
import { DAY_SECONDS, type Env, nowSeconds } from "../core/env.ts";
import { domainOf, inboxSending, OWN_RECIPIENTS_MAX, SHARED_RECIPIENTS_A_DAY, sharedDomains } from "../domains/names.ts";
import { addressesOf, type MailFull, type Part } from "../mail/model.ts";
import { FORWARD_BYTES_MAX, type MailServer, MailServerError, type Outgoing, type Sent } from "../mail/server.ts";

/** The one sending address an inbox's view names: the inbox's own. */
export const GATE_IDENTITY = "inbox";

export type Carrier = { send: (server: MailServer, out: Outgoing) => Promise<Sent> };

/**
 * Email Service codes that say the mail did not leave: the request or the account was turned down before sending
 * (developers.cloudflare.com/email-service/api/send-emails/workers-api). Any other failure leaves open whether it left.
 */
const NOT_SENT = new Set([
	"E_VALIDATION_ERROR",
	"E_FIELD_MISSING",
	"E_TOO_MANY_RECIPIENTS",
	"E_TOO_MANY_ATTACHMENTS",
	"E_SENDER_NOT_VERIFIED",
	"E_SENDER_DOMAIN_NOT_AVAILABLE",
	"E_SENDER_DOMAIN_NOT_CONFIGURED",
	"E_EMAIL_SENDING_NOT_READY",
	"E_RECIPIENT_NOT_ALLOWED",
	"E_RECIPIENT_PLAN_RESTRICTED",
	"E_RECIPIENT_SUPPRESSED",
	"E_ACCOUNT_SUSPENDED",
	"E_CONTENT_TOO_LARGE",
	"E_RATE_LIMIT_EXCEEDED",
	"E_DAILY_LIMIT_EXCEEDED",
	"E_HEADER_NOT_ALLOWED",
	"E_HEADER_USE_API_FIELD",
	"E_HEADER_VALUE_INVALID",
	"E_HEADER_VALUE_TOO_LONG",
	"E_HEADER_NAME_INVALID",
	"E_HEADERS_TOO_LARGE",
	"E_HEADERS_TOO_MANY",
]);

const gone = (): MailServerError => new MailServerError("method", "The mail server has no such mail.", "notFound");
const tooLarge = (): MailServerError => new MailServerError("method", "The draft's files are larger than an agent inbox sends.", "tooLarge");
const cut = (): MailServerError => new MailServerError("method", "The draft's text is longer than an agent inbox sends.", "tooLarge");
const tooMany = (max: number): MailServerError =>
	new MailServerError("method", `A mail from this address goes to ${max === 1 ? "one recipient" : `at most ${max} recipients`}.`, "tooManyRecipients");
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

/** What a failed `send()` means: a refusal before sending, or a send whose outcome is not known. */
export function sendFailure(error: unknown): MailServerError {
	const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null;
	// A TypeError is the binding refusing the message's shape before anything is sent.
	if (error instanceof TypeError || (code !== null && NOT_SENT.has(code))) return new MailServerError("method", "Cloudflare did not send the mail.", code ?? "carrier", code ? `It said: ${code}.` : null);
	return new MailServerError("unreachable", "Cloudflare did not say whether the mail left.");
}

/** The draft's own body of one type, whole: a body the server cut would send half a mail. */
function bodyOf(mail: MailFull, parts: readonly Part[] | undefined, type: string): string {
	const values = (parts ?? []).flatMap((part) => (part.partId && part.type === type ? [mail.bodyValues[part.partId]] : []));
	if (values.some((value) => value?.isTruncated)) throw cut();
	return values
		.map((value) => value?.value ?? "")
		.filter(Boolean)
		.join("\n\n");
}

async function filesOf(server: MailServer, mail: MailFull): Promise<EmailAttachment[]> {
	const files: EmailAttachment[] = [];
	let bytes = 0;
	for (const [index, file] of mail.attachments.entries()) {
		const name = file.name ?? `file ${index + 1}`;
		const content = await streamWithin((await server.download(file.blobId, name, file.type)).body, FORWARD_BYTES_MAX - bytes, file.size);
		if (!content) throw tooLarge();
		bytes += content.byteLength;
		files.push({ disposition: "attachment", filename: name, type: file.type, content });
	}
	return files;
}

const idList = (ids: readonly string[] | null | undefined): string => (ids ?? []).map((id) => `<${id}>`).join(" ");

function messageOf(address: string, mail: MailFull, files: EmailAttachment[]): EmailMessageBuilder {
	const [to, cc, bcc] = [addressesOf(mail.to), addressesOf(mail.cc), addressesOf(mail.bcc)];
	const text = bodyOf(mail, mail.textBody, "text/plain");
	const html = bodyOf(mail, mail.htmlBody, "text/html");
	const answered = idList(mail.inReplyTo ?? (mail.references?.length ? [mail.references.at(-1) as string] : null));
	const references = idList(mail.references);
	const headers: Record<string, string> = { ...(answered ? { "In-Reply-To": answered } : {}), ...(references ? { References: references } : {}) };
	return {
		from: address,
		subject: mail.subject ?? "",
		...(text ? { text } : {}),
		...(html ? { html } : {}),
		...(Object.keys(headers).length > 0 ? { headers } : {}),
		...(files.length > 0 ? { attachments: files } : {}),
		...(cc.length > 0 ? { cc } : {}),
		...(bcc.length > 0 ? { bcc } : {}),
		to,
	};
}

/** One inbox's carrier on this copy; null when its inboxes send nothing. A shared domain's inbox is held to one recipient a mail. */
export function carrierOf(env: Pick<Env, "DB" | "MAIL_OUT" | "INBOX_SENDING" | "INBOX_DOMAINS">, inbox: { id: string; address: string }): Carrier | null {
	const out = env.MAIL_OUT;
	if (!out || !inboxSending(env)) return null;
	const shared = sharedDomains(env).includes(domainOf(inbox.address));
	return {
		send: async (server, outgoing) => {
			const [mail] = await server.fulls([outgoing.mailId], false, true);
			if (!mail) throw gone();
			const max = shared ? 1 : OWN_RECIPIENTS_MAX;
			if (new Set(addressesOf(mail.to, mail.cc, mail.bcc)).size > max) throw tooMany(max);
			const message = messageOf(inbox.address, mail, await filesOf(server, mail));
			const claim = shared ? await claimSharedSend(env.DB, inbox.id, nowSeconds()) : null;
			if (shared && !claim) throw daySpent();
			try {
				await out.send(message);
			} catch (error) {
				const failed = sendFailure(error);
				if (claim && failed.fault !== "unreachable") await releaseSharedSend(env.DB, claim);
				throw failed;
			}
			// The mail left. Taking the draft out only tidies: a failure here must not report the send as failed.
			await server.destroyMails([outgoing.mailId]).catch(() => undefined);
			return { refused: [] };
		},
	};
}
