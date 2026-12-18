// What the IMAP and SMTP libraries throw, as the faults the tools know (src/mail/server.ts).
import { MailServerError } from "../mail/server.ts";

type Thrown = { code?: unknown; authenticationFailed?: unknown; serverResponseCode?: unknown; responseStatus?: unknown; responseText?: unknown; response?: unknown };

/** A sign-in the server turned down for a reason that is not the password. */
const BUSY_CODE = /^(UNAVAILABLE|LIMIT|INUSE|SERVERBUG|CONTACTADMIN)$/;
const BUSY_WORDS = /too many|try again|temporar/i;
/** Error codes of the libraries that mean our own call was wrong: those stay failures of ours. */
const OUR_MISTAKE = /^(Invalid|Missing|Uid|Unsupported)/;

/** What went wrong at the mail server, as the tools know it. Anything else is passed on as it is. */
export function faultOf(error: unknown): unknown {
	if (error instanceof MailServerError || typeof error !== "object" || error === null) return error;
	const thrown = error as Thrown;
	const said = typeof thrown.responseText === "string" ? thrown.responseText : typeof thrown.response === "string" ? thrown.response : null;
	if (thrown.authenticationFailed === true || thrown.code === "EAUTH") {
		const busy = BUSY_CODE.test(String(thrown.serverResponseCode ?? "")) || BUSY_WORDS.test(said ?? "");
		return busy ? new MailServerError("unreachable", "The mail server is busy and did not sign us in.") : new MailServerError("refused", "The mail server did not take the app password or sign-in.");
	}
	if (typeof thrown.responseStatus === "string" || thrown.code === "EENVELOPE" || thrown.code === "EMESSAGE") {
		return new MailServerError("method", "The mail server refused the call.", String(thrown.serverResponseCode ?? thrown.code ?? "refused"), said ? `It said: ${said}.` : null);
	}
	if (typeof thrown.code === "string" && !OUR_MISTAKE.test(thrown.code)) return new MailServerError("unreachable", "The mail server did not answer.");
	return error;
}

export const gone = (): MailServerError => new MailServerError("method", "The mail server has no such mail.", "notFound");
