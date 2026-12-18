// Sending through this copy's own Cloudflare Email Sending: the `send_email` binding MAIL_OUT. Shared domains' inboxes send only so,
// and own domains whose carrier is `cloudflare`.
import { MailServerError } from "../../mail/server.ts";
import type { Outbound, Transport } from "./message.ts";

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

/** What a failed `send()` means: a refusal before sending, or a send whose outcome is not known. */
export function sendFailure(error: unknown): MailServerError {
	const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null;
	// A TypeError is the binding refusing the message's shape before anything is sent.
	if (error instanceof TypeError || (code !== null && NOT_SENT.has(code))) return new MailServerError("method", "Cloudflare did not send the mail.", code ?? "carrier", code ? `It said: ${code}.` : null);
	return new MailServerError("unreachable", "Cloudflare did not say whether the mail left.");
}

function builderOf(message: Outbound): EmailMessageBuilder {
	const attachments = message.files.map((file): EmailAttachment => ({ disposition: "attachment", filename: file.filename, type: file.type, content: file.content }));
	return {
		from: message.from,
		subject: message.subject,
		...(message.text ? { text: message.text } : {}),
		...(message.html ? { html: message.html } : {}),
		...(Object.keys(message.headers).length > 0 ? { headers: message.headers } : {}),
		...(attachments.length > 0 ? { attachments } : {}),
		...(message.cc.length > 0 ? { cc: message.cc } : {}),
		...(message.bcc.length > 0 ? { bcc: message.bcc } : {}),
		to: message.to,
	};
}

export function cloudflareTransport(out: SendEmail): Transport {
	return {
		send: async (message) => {
			try {
				await out.send(builderOf(message));
			} catch (error) {
				throw sendFailure(error);
			}
			return [];
		},
	};
}
