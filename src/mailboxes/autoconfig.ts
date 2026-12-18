// Reading Thunderbird/Mozilla autoconfig XML and finding who hosts a mail exchanger.
import { getAttributeValue, getElementsByTagName, textContent } from "domutils";
import { parseDocument } from "htmlparser2";
import { getDomain } from "tldts-icann";
import { textWithin } from "../core/bounded.ts";
import type { SmtpServer } from "../imap/login.ts";
import { serverUrl } from "../jmap/client.ts";

export const IMAPS_PORT = 993;
export const SMTPS_PORT = 465;
export const SUBMISSION_PORT = 587;
/** How long a look-up may take. Connecting tries several, one after another, while the person waits. */
export const LOOKUP_MS = 8_000;
export const soon = (): AbortSignal => AbortSignal.timeout(LOOKUP_MS);
/** The most bytes read of one look-up's answer: each is a short record or a small file. */
export const LOOKUP_BYTES_MAX = 262_144;
const AUTOCONFIG = "https://autoconfig.thunderbird.net/v1.1/";

/** A mailbox's reading and sending servers. `local`: the server signs in by the part of the address before the @. */
export type MailServers = { imap: string; smtp: SmtpServer[]; local: boolean };

export const smtpOn = (host: string, port: number): SmtpServer => ({ host, port, secure: port === SMTPS_PORT });
export const bothPorts = (host: string): SmtpServer[] => [smtpOn(host, SMTPS_PORT), smtpOn(host, SUBMISSION_PORT)];

/** A host name we will send a password to: the rules of a JMAP server's address (src/jmap/client.ts). */
export function mailHost(text: string): string | null {
	const name = text.trim().toLowerCase();
	if (name.length > 253 || !/^[a-z0-9.-]+$/.test(name)) return null;
	const url = serverUrl(`https://${name}`);
	return url?.hostname === name ? name : null;
}

type Document = ReturnType<typeof parseDocument>;
type Element = ReturnType<typeof getElementsByTagName>[number];

const servers = (doc: Document, tag: string, type: string): Element[] => getElementsByTagName(tag, doc).filter((one) => getAttributeValue(one, "type") === type);
const field = (server: Element, name: string): string => {
	const found = getElementsByTagName(name, server.children, false, 1)[0];
	return found ? textContent(found).trim() : "";
};

/**
 * The servers a Thunderbird autoconfig file names (the format mail clients share): the first IMAP server on the TLS port, and the
 * SMTP servers on the two ports Mailvalet uses.
 */
export function serversIn(xml: string, domain: string): MailServers | null {
	const named = (text: string): string | null => mailHost(text.replaceAll("%EMAILDOMAIN%", domain));
	const doc = parseDocument(xml, { xmlMode: true });
	const reading = servers(doc, "incomingServer", "imap").find((one) => field(one, "socketType") === "SSL" && field(one, "port") === String(IMAPS_PORT));
	const imap = reading ? named(field(reading, "hostname")) : null;
	if (!reading || !imap) return null;
	const smtp = servers(doc, "outgoingServer", "smtp").flatMap((one) => {
		const host = named(field(one, "hostname"));
		const port = Number(field(one, "port"));
		const fits = (field(one, "socketType") === "SSL" && port === SMTPS_PORT) || (field(one, "socketType") === "STARTTLS" && port === SUBMISSION_PORT);
		return host && fits ? [smtpOn(host, port)] : [];
	});
	return { imap, smtp, local: field(reading, "username") === "%EMAILLOCALPART%" };
}

/** Who runs a mail exchanger, by the name it is registered under: "aspmx.l.google.com" is "google.com", "mx.yandex.com.tr" is "yandex.com.tr". */
export const providerOf = (exchanger: string): string | null => getDomain(exchanger);

async function readAutoconfig(url: string, domain: string): Promise<MailServers | null> {
	const response = await fetch(url, { redirect: "manual", signal: soon() }).catch(() => null);
	const xml = response?.ok ? await textWithin(response, LOOKUP_BYTES_MAX).catch(() => null) : null;
	return xml === null ? null : serversIn(xml, domain);
}

/** Domain-local Mozilla Autoconfig before Thunderbird ISPDB. */
export async function autoconfig(domain: string): Promise<MailServers | null> {
	const urls = [
		mailHost(domain) ? `https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml` : null,
		mailHost(`autoconfig.${domain}`) ? `https://autoconfig.${domain}/mail/config-v1.1.xml` : null,
	];
	const local = await Promise.all(urls.map((url) => (url ? readAutoconfig(url, domain) : Promise.resolve(null))));
	return local[0] ?? local[1] ?? (await readAutoconfig(`${AUTOCONFIG}${encodeURIComponent(domain)}`, domain));
}
