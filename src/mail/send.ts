// Mailvalet's own email (sign-in codes, approval notices) from MAIL_FROM through SMTP_HOST, SMTP submission over TLS
// (src/imap/smtp.ts). Off until all three are set.
import type { Env } from "../core/env.ts";
import { escapeHtml } from "../text/escape.ts";

const SMTP_PORT = 465;

export type Mail = { to: string; subject: string; text: string; html: string; headers?: Record<string, string> };
/** Sends one mail. Tests pass their own. */
export type Transport = (mail: Mail) => Promise<void>;

export const mailOn = (env: Env): boolean => Boolean(env.SMTP_PASSWORD && env.MAIL_FROM && env.SMTP_HOST && env.SMTP_HOST !== "none");

/** The SMTP line and the mail library load here, at send time: a request that sends no mail does not pay for them. */
export const smtp =
	(env: Env): Transport =>
	async (mail) => {
		const { post } = await import("../imap/smtp.ts");
		const from = env.MAIL_FROM ?? "";
		const login = { smtp: { host: env.SMTP_HOST ?? "", port: SMTP_PORT, secure: true }, user: from, secret: { pass: env.SMTP_PASSWORD ?? "" }, ehlo: new URL(env.PUBLIC_URL).hostname };
		await post(login, { from: { name: "Mailvalet", address: from }, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, ...(mail.headers ? { headers: mail.headers } : {}) });
	};

/** A plain notice: the same lines as text and as HTML paragraphs, marked auto-generated (RFC 3834). */
export const notice = (to: string, subject: string, lines: string[], headers?: Record<string, string>): Mail => ({
	to,
	subject,
	text: lines.join("\n\n"),
	html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join(""),
	headers: { "Auto-Submitted": "auto-generated", ...headers },
});
