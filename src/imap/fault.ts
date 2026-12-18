// What the IMAP and SMTP libraries throw, as the faults the tools know (src/mail/server.ts).
import { MailServerError } from "../mail/server.ts";

type Thrown = { code?: unknown; authenticationFailed?: unknown; serverResponseCode?: unknown; responseCode?: unknown; responseStatus?: unknown; responseText?: unknown; response?: unknown };

/** A sign-in the server turned down for a reason that is not the password. */
const BUSY_CODE = /^(UNAVAILABLE|LIMIT|INUSE|SERVERBUG|CONTACTADMIN)$/;
const BUSY_WORDS = /too many|try again|temporar/i;
/** SMTP replies 400 to 499 say "not now" (RFC 5321 4.2.1): a sign-in answered with one is no wrong password. */
const SMTP_TRANSIENT_MIN = 400;
const SMTP_TRANSIENT_MAX = 499;
/** Error codes of the libraries that mean our own call was wrong: those stay failures of ours. */
const OUR_MISTAKE = /^(Invalid|Missing|Uid|Unsupported)/;

const transient = (code: unknown): boolean => typeof code === "number" && code >= SMTP_TRANSIENT_MIN && code <= SMTP_TRANSIENT_MAX;

/**
 * What went wrong at the mail server, as the tools know it. Anything else is passed on as it is. Only a sign-in turned down is
 * `refused`: a sender, recipient or message the server refuses (MAIL FROM, RCPT TO, DATA) is `method`, so it never stops a domain's
 * sending (src/gate/carriers/smtp.ts) nor marks a mailbox for reconnecting.
 */
export function faultOf(error: unknown): unknown {
	if (error instanceof MailServerError || typeof error !== "object" || error === null) return error;
	const thrown = error as Thrown;
	const said = typeof thrown.responseText === "string" ? thrown.responseText : typeof thrown.response === "string" ? thrown.response : null;
	if (thrown.authenticationFailed === true || thrown.code === "EAUTH") {
		const busy = transient(thrown.responseCode) || BUSY_CODE.test(String(thrown.serverResponseCode ?? "")) || BUSY_WORDS.test(said ?? "");
		return busy ? new MailServerError("unreachable", "The mail server is busy and did not sign us in.") : new MailServerError("refused", "The mail server did not take the app password or sign-in.");
	}
	if (typeof thrown.responseStatus === "string" || thrown.code === "EENVELOPE" || thrown.code === "EMESSAGE") {
		return new MailServerError("method", "The mail server refused the call.", String(thrown.serverResponseCode ?? thrown.code ?? "refused"), said ? `It said: ${said}.` : null);
	}
	if (typeof thrown.code === "string" && !OUR_MISTAKE.test(thrown.code)) return new MailServerError("unreachable", "The mail server did not answer.");
	return error;
}

export const gone = (): MailServerError => new MailServerError("method", "The mail server has no such mail.", "notFound");
