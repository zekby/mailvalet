// Sending over SMTP: one line to the server for one mail, closed after it. A mailbox's own sends go this way, an agent inbox's on a
// domain whose carrier is the person's own SMTP server (src/gate/carriers/smtp.ts), and the mail Mailvalet writes itself (src/mail/send.ts).
import net from "node:net";
import tls from "node:tls";
import { createTransport, type SendMailOptions } from "nodemailer";
import { addressOf } from "../core/dial.ts";
import { faultOf } from "./fault.ts";
import { CONNECT_MS, type ImapLogin, SOCKET_MS } from "./login.ts";

/** What it takes to sign in to an SMTP server: a mailbox's own, or the one Mailvalet's own mail leaves through. */
export type SmtpLogin = Pick<ImapLogin, "smtp" | "user" | "secret" | "ehlo" | "ca">;

/**
 * The line to the SMTP server, opened by the server's name. Left to itself the mail library looks the name up and dials one of the
 * addresses, which the Workers runtime cannot always reach (measured 2026-12-16); the runtime finds its own way to a name.
 * The standalone server dials the address it checked (src/core/dial.ts); the certificate is read against the name either way.
 */
async function lineTo(login: SmtpLogin): Promise<net.Socket> {
	const { host, port, secure } = login.smtp;
	const address = await addressOf(host);
	return new Promise((resolve, reject) => {
		const socket = secure ? tls.connect({ host: address, port, ...(net.isIP(host) ? {} : { servername: host }), ...(login.ca ? { ca: login.ca } : {}) }) : net.connect({ host: address, port });
		const late = setTimeout(() => socket.destroy(Object.assign(new Error("The SMTP server did not answer in time."), { code: "ETIMEDOUT" })), CONNECT_MS);
		socket.once(secure ? "secureConnect" : "connect", () => {
			clearTimeout(late);
			resolve(socket);
		});
		socket.once("error", (error) => {
			clearTimeout(late);
			reject(error);
		});
	});
}

/** Runs `work` on a signed-out SMTP transport over a fresh line, and closes the line after it. */
async function overSmtp<T>(login: SmtpLogin, work: (transport: ReturnType<typeof createTransport>) => Promise<T>): Promise<T> {
	const auth = "pass" in login.secret ? { user: login.user, pass: login.secret.pass } : { type: "OAuth2" as const, user: login.user, accessToken: await login.secret.token() };
	const line = await lineTo(login);
	const transport = createTransport({
		host: login.smtp.host,
		port: login.smtp.port,
		connection: line,
		secured: login.smtp.secure,
		secure: login.smtp.secure,
		// On the submission port the password goes only after the line is encrypted.
		requireTLS: !login.smtp.secure,
		auth,
		// Signs in even when the server's greeting offers no AUTH: a check or a send that skipped it would pass without proving the secret.
		forceAuth: true,
		name: login.ehlo,
		connectionTimeout: CONNECT_MS,
		greetingTimeout: CONNECT_MS,
		socketTimeout: SOCKET_MS,
		disableFileAccess: true,
		disableUrlAccess: true,
		...(login.ca ? { tls: { ca: login.ca } } : {}),
	});
	try {
		return await work(transport);
	} finally {
		transport.close();
		line.destroy();
	}
}

/**
 * Hands a finished mail to the SMTP server. The recipients the server would not take: it sends to the others all the same, and
 * throws only when it takes none.
 */
export async function deliver(login: ImapLogin, envelope: { from: string; to: string[] }, raw: Buffer): Promise<string[]> {
	const told = (await overSmtp(login, (transport) => transport.sendMail({ envelope, raw }))) as { rejected?: (string | { address: string })[] };
	return (told.rejected ?? []).map((one) => (typeof one === "string" ? one : one.address));
}

/**
 * Hands a mail built field by field to the SMTP server: Bcc goes to the envelope only. The recipients the server would not take;
 * it throws only when it takes none.
 */
export async function submit(login: SmtpLogin, message: SendMailOptions): Promise<string[]> {
	const told = (await overSmtp(login, (transport) => transport.sendMail(message))) as { rejected?: (string | { address: string })[] };
	return (told.rejected ?? []).map((one) => (typeof one === "string" ? one : one.address));
}

/** A mail Mailvalet wrote itself. */
export type Letter = { from: { name: string; address: string }; to: string; subject: string; text: string; html: string; headers?: Record<string, string> };

/** Sends a letter. Throws when the server does not take it. */
export async function post(login: SmtpLogin, letter: Letter): Promise<void> {
	await overSmtp(login, (transport) => transport.sendMail(letter));
}

/** Signs in to send once and leaves. Nothing is sent. */
export async function checkSending(login: SmtpLogin): Promise<void> {
	try {
		await overSmtp(login, (transport) => transport.verify());
	} catch (error) {
		throw faultOf(error);
	}
}
