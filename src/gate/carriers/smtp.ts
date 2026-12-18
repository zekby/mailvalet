// Sending through the person's own SMTP server, with the login set for the domain (src/domains/sending.ts). The password goes only
// to the host the person typed, over TLS from the start (465) or after STARTTLS (587), and nowhere else (src/imap/smtp.ts). A login
// the server turns down stops the domain's sending (src/domains/operations.ts); it is never the landing mailbox's to reconnect. A
// recipient or mail the server refuses fails that one send only: Cloudflare Email Sending on Workers Free refuses every address
// that is no verified destination of the account (550 5.7.1 at RCPT TO), and the login is still good.
import { Buffer } from "node:buffer";
import type { SendMailOptions } from "nodemailer";
import { type Env, nowSeconds } from "../../core/env.ts";
import type { SmtpConfig } from "../../domains/config.ts";
import { sendingRefused } from "../../domains/operations.ts";
import { faultOf } from "../../imap/fault.ts";
import type { SmtpLogin } from "../../imap/smtp.ts";
import { MailServerError } from "../../mail/server.ts";
import type { Outbound, Transport } from "./message.ts";

const TLS_PORT = 465;

/** Hands one mail to the server: `submit` of src/imap/smtp.ts, loaded on use, or a stand-in in tests. */
export type Submit = (login: SmtpLogin, message: SendMailOptions) => Promise<string[]>;
const submitting: Submit = async (login, message) => (await import("../../imap/smtp.ts")).submit(login, message);

/** The login to the exact host typed, on its port. */
export function smtpLogin(env: Pick<Env, "PUBLIC_URL">, config: SmtpConfig): SmtpLogin {
	return { smtp: { host: config.host, port: config.port, secure: config.port === TLS_PORT }, user: config.user, secret: { pass: config.password }, ehlo: new URL(env.PUBLIC_URL).hostname };
}

const mailOf = (message: Outbound): SendMailOptions => ({
	from: message.from,
	to: message.to,
	cc: message.cc,
	bcc: message.bcc,
	subject: message.subject,
	...(message.text ? { text: message.text } : {}),
	...(message.html ? { html: message.html } : {}),
	headers: message.headers,
	attachments: message.files.map((file) => ({ filename: file.filename, contentType: file.type, content: Buffer.from(file.content.buffer, file.content.byteOffset, file.content.byteLength) })),
});

/** A refusal of the domain's own login, told as one: a `refused` fault would ask the person to reconnect the landing mailbox. */
export const carrierRefused = (said: string): MailServerError => new MailServerError("method", said, "carrierRefused", "Set the domain's sending again in the panel.");

export function smtpTransport(env: Pick<Env, "DB" | "PUBLIC_URL">, domainId: string, config: SmtpConfig, sealed: string, submit: Submit = submitting): Transport {
	const login = smtpLogin(env, config);
	return {
		send: async (message) => {
			try {
				return await submit(login, mailOf(message));
			} catch (error) {
				const fault = faultOf(error);
				if (!(fault instanceof MailServerError)) throw new MailServerError("unreachable", "The domain's SMTP server did not say whether the mail left.");
				if (fault.fault !== "refused") throw fault;
				await sendingRefused(env.DB, domainId, "smtp", sealed, nowSeconds());
				throw carrierRefused("The domain's SMTP server did not take its login.");
			}
		},
	};
}
