// Each automatic connection needs an explicit choice of one JMAP origin or one IMAP and SMTP pair.
// Re-discovery must reproduce that exact choice before any login. A refusal never sends the password to another candidate.
import type { Env } from "../core/env.ts";
import type { Secret } from "../imap/login.ts";
import { basicAuth, openSession, serverUrl } from "../jmap/client.ts";
import { MailServerError } from "../mail/server.ts";
import { bothPorts, candidatesOf, IMAPS_PORT, jmapAt, type MailServers, mailHost, mailServersOf, SMTPS_PORT, SUBMISSION_PORT, smtpOn, WELL_KNOWN } from "./discover.ts";
import type { MailboxAuth } from "./providers.ts";
import { type Place, saveMailbox } from "./store.ts";

export type ConnectInput = { address: string; password: string; server?: string; username?: string; name?: string; imap?: string; smtp?: string; approved?: string };
export type Refusal = "bad_server" | "no_server" | "no_smtp" | "refused" | "unreachable" | "too_many" | "taken";
export type Connected = { id: string } | { error: Refusal; said: string } | { error: "confirm"; said: string; servers: string[] };

const SAID: Record<Refusal, string> = {
	bad_server: "Give the server by its name, like mail.example.com.",
	no_server: "We found no mail server for this address. Give your mail server's names.",
	no_smtp: "We can read this mailbox, but found no server that sends its mail. Give the SMTP server's name.",
	refused: "The mail server did not take this password. Use an app password of the mailbox.",
	unreachable: "The mail server did not answer.",
	too_many: "You have connected the most mailboxes one person can.",
	taken: "This login is already another of your mailboxes. Connect this mailbox with its own login.",
};
const CONFIRM = "Choose only servers your mail provider lists for signing in. Your app password will go to the selected servers.";

const refusal = (error: Refusal): Connected => ({ error, said: SAID[error] });

/** `replaces`: the id of the person's mailbox of this address that this login takes over, keeping its grants. */
export type Who = { userId: string; address: string; username: string; name: string; replaces?: string | null };
/** What signs in now (`secret`), and what is kept for later sign-ins (`kept`, sealed): the same app password, or a sign-in's token bundle. */
export type Signing = { secret: Secret; kept: string; auth: MailboxAuth; keepsSent?: boolean };

const withPassword = (password: string): Signing => ({ secret: { pass: password }, kept: password, auth: "password" });

async function keep(env: Env, who: Who, signing: Signing, username: string, place: Place, now: number): Promise<Connected> {
	const saved = await saveMailbox(env, { userId: who.userId, address: who.address, name: who.name, username, secret: signing.kept, auth: signing.auth, replaces: who.replaces ?? null }, place, now);
	return "id" in saved ? saved : refusal(saved.error);
}

async function connectJmap(env: Env, who: Who, password: string, url: URL, now: number): Promise<Connected> {
	try {
		const session = await openSession(url, basicAuth(who.username, password));
		return await keep(env, who, withPassword(password), who.username, { kind: "jmap", sessionUrl: url.href, apiUrl: session.apiUrl, downloadUrl: session.downloadUrl, accountId: session.accountId }, now);
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		return error.fault === "refused" ? refusal("refused") : { error: "unreachable", said: error.message };
	}
}

/** A typed server name, with the port when one was typed after a colon; null when it is no host name or no port of `ports`. */
function typedHost(text: string, ports: readonly number[]): { host: string; port: number | null } | null {
	const [name, port, ...more] = text.trim().split(":");
	const host = mailHost(name ?? "");
	if (!host || more.length > 0 || (port !== undefined && !ports.includes(Number(port)))) return null;
	return { host, port: port === undefined ? null : Number(port) };
}

/** Signs in to read, then to send at the first SMTP server of `servers` that takes the sign-in, and keeps the mailbox. */
export async function connectImap(env: Env, who: Who, signing: Signing, servers: MailServers, now: number): Promise<Connected> {
	const { checkReading, checkSending } = await import("../imap/server.ts");
	const user = servers.local ? who.address.slice(0, who.address.lastIndexOf("@")) : who.username;
	const login = { host: servers.imap, port: IMAPS_PORT, user, secret: signing.secret, address: who.address, ehlo: new URL(env.PUBLIC_URL).hostname, keepsSent: signing.keepsSent };
	const [first] = servers.smtp;
	if (!first) return refusal("no_smtp");
	try {
		await checkReading({ ...login, smtp: first });
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		return refusal(error.fault === "refused" ? "refused" : "unreachable");
	}
	for (const smtp of servers.smtp) {
		try {
			await checkSending({ ...login, smtp });
			return await keep(env, who, signing, user, { kind: "imap", imapHost: servers.imap, smtp }, now);
		} catch (error) {
			if (!(error instanceof MailServerError)) throw error;
		}
	}
	return refusal("no_smtp");
}

type Choice = { label: string; jmap: URL } | { label: string; servers: MailServers };

const jmapChoice = (url: URL): Choice => ({ label: `JMAP ${url.hostname}:443`, jmap: url });

function pairs(servers: MailServers[], typedName: boolean): Choice[] {
	return servers.flatMap(({ imap, smtp, local }) => smtp.map((sending) => ({
		label: `IMAP ${imap}:${IMAPS_PORT} + SMTP ${sending.host}:${sending.port}${sending.secure ? "" : " (STARTTLS)"}`,
		servers: { imap, smtp: [sending], local: !typedName && local },
	})));
}

async function discover(address: string, typedName: boolean): Promise<Choice[]> {
	const [urls, servers] = await Promise.all([candidatesOf(address), mailServersOf(address)]);
	const found = await Promise.all(urls.map(jmapAt));
	return [...found.flatMap((url) => (url ? [jmapChoice(url)] : [])), ...pairs(servers, typedName)];
}

/**
 * Signs in at the person's mail server and keeps the mailbox. With no server named, JMAP is looked for first, then IMAP and SMTP.
 * `server` names a JMAP server; `imap` and `smtp` name those servers.
 */
export async function connectMailbox(env: Env, userId: string, input: ConnectInput, now: number): Promise<Connected> {
	const address = input.address.trim().toLowerCase();
	const typedName = Boolean(input.username?.trim());
	const who: Who = { userId, address, username: input.username?.trim() || address, name: input.name?.trim() || address };
	const signing = withPassword(input.password);
	let choices: Choice[];
	const given = input.server?.trim();
	if (given) {
		const typed = serverUrl(given.includes("://") ? given : `https://${given}`);
		if (!typed) return refusal("bad_server");
		const url = typed.pathname === "/" ? new URL(WELL_KNOWN, typed) : typed;
		const at = await jmapAt(url);
		if (!at) return refusal("unreachable");
		if (at.origin === url.origin) return connectJmap(env, who, input.password, at, now);
		// It takes its calls on another name, which the person did not type: that name waits for their yes.
		choices = [jmapChoice(at)];
	} else if (input.imap?.trim() || input.smtp?.trim()) {
		const imap = typedHost(input.imap ?? "", [IMAPS_PORT]);
		const typedSmtp = input.smtp?.trim() ? typedHost(input.smtp, [SMTPS_PORT, SUBMISSION_PORT]) : null;
		// With only the reading server named, the sending one is looked for beside it: a name the person did not type, so it waits for their yes.
		const smtp = input.smtp?.trim() ? typedSmtp : imap && { host: imap.host.replace(/^imap\./, "smtp."), port: null };
		if (!imap || !smtp) return refusal("bad_server");
		const servers = { imap: imap.host, smtp: smtp.port ? [smtpOn(smtp.host, smtp.port)] : bothPorts(smtp.host), local: false };
		if (typedSmtp) return connectImap(env, who, signing, servers, now);
		choices = pairs([servers], typedName);
	} else {
		choices = await discover(address, typedName);
	}
	if (!choices.length) return refusal("no_server");
	const choice = choices.find((one) => one.label === input.approved);
	if (!choice) return { error: "confirm", said: CONFIRM, servers: [...new Set(choices.map((one) => one.label))] };
	return "jmap" in choice ? connectJmap(env, who, input.password, choice.jmap, now) : connectImap(env, who, signing, choice.servers, now);
}
