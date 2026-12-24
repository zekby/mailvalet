// Discovery supplies choices for the connect dialog. All probes run without credentials.
import { jsonWithin } from "../core/bounded.ts";
import { exchangersIn, hostOf, lookup, type RecordType } from "../core/dns.ts";
import { serverUrl } from "../jmap/client.ts";
import { autoconfig, bothPorts, IMAPS_PORT, LOOKUP_BYTES_MAX, type MailServers, mailHost, providerOf, SMTPS_PORT, smtpOn, soon, SUBMISSION_PORT } from "./autoconfig.ts";

export { bothPorts, IMAPS_PORT, type MailServers, mailHost, providerOf, serversIn, SMTPS_PORT, smtpOn, SUBMISSION_PORT } from "./autoconfig.ts";

export const WELL_KNOWN = "/.well-known/jmap";
export const HTTPS_PORT = 443;
const CANDIDATES_MAX = 4;

const dns = async (name: string, type: RecordType): Promise<string[]> => (await lookup(name, type, soon()))?.data ?? [];

const domainOf = (address: string): string => address.slice(address.lastIndexOf("@") + 1).toLowerCase();

/** A domain's mail exchangers, the first choice first. MX data: "preference host". */
export async function exchangers(domain: string): Promise<string[]> {
	return exchangersIn(await dns(domain, "MX"));
}

/** The targets of a service's SRV records on one port (RFC 2782 priority/weight; `.` means not offered per RFC 6186 / RFC 8314). */
export async function service(name: string, port: number): Promise<string[]> {
	const all = (await dns(name, "SRV")).map((data) => data.split(/\s+/));
	if (all.some((parts) => parts[3] === ".")) return [];
	const records = all.filter((parts) => parts[2] === String(port)).sort((a, b) => Number(a[0]) - Number(b[0]) || Number(b[1]) - Number(a[1]));
	return records.flatMap((parts) => mailHost(hostOf(parts[3] ?? "")) ?? []);
}

/** Possible JMAP session resources in discovery order. */
export async function candidatesOf(address: string): Promise<URL[]> {
	const domain = domainOf(address);
	const [srv, mx] = await Promise.all([service(`_jmap._tcp.${domain}`, HTTPS_PORT), exchangers(domain)]);
	return [...new Set([...srv, domain, ...mx])].slice(0, CANDIDATES_MAX).flatMap((host) => {
		const name = mailHost(host);
		return name ? [new URL(`https://${name}${WELL_KNOWN}`)] : [];
	});
}

/** A JMAP session object (RFC 8620 2): Stalwart answers one with no accounts in it when asked without a password (measured 2026-12-16). */
const isJmapSession = (body: unknown): boolean => {
	const capabilities = (body as { capabilities?: unknown } | null)?.capabilities;
	return typeof capabilities === "object" && capabilities !== null && "urn:ietf:params:jmap:core" in capabilities;
};

/** `calls`: where a JMAP server says its calls go (`apiUrl`); null when it asks for a password first, or does not say. */
type Answering = { calls: string | null };

/** What an address answers as a JMAP session resource when asked without a password: it asks for one, or gives a session with no accounts, inside its own origin. Null when it is none. */
async function answering(url: URL): Promise<Answering | null> {
	let at = url;
	for (let hop = 0; hop < 3; hop++) {
		const response = await fetch(at, { headers: { accept: "application/json" }, redirect: "manual", signal: soon() }).catch(() => null);
		if (!response) return null;
		if (response.status === 401) return { calls: null };
		if (response.ok) {
			const session = await jsonWithin(response, LOOKUP_BYTES_MAX);
			if (!isJmapSession(session)) return null;
			const { apiUrl } = session as { apiUrl?: unknown };
			return { calls: typeof apiUrl === "string" ? apiUrl : null };
		}
		const location = response.headers.get("location");
		if (response.status < 300 || response.status >= 400 || !location || !URL.canParse(location, at)) return null;
		const next = new URL(location, at);
		if (next.origin !== url.origin) return null;
		at = next;
	}
	return null;
}

const staysOn = (url: URL, { calls }: Answering): boolean => calls === null || (URL.canParse(calls) && new URL(calls).origin === url.origin);

/**
 * The session resource to sign in at for an address that answers like JMAP; null when there is none. One server may answer on many
 * names and take its calls on one (Stalwart, for every domain it hosts): then it is that name's. The caller asks the person before a
 * password goes to a name they did not choose.
 */
export async function jmapAt(url: URL): Promise<URL | null> {
	const here = await answering(url);
	if (!here) return null;
	if (staysOn(url, here)) return url;
	const named = serverUrl(here.calls ?? "");
	if (!named) return null;
	const there = new URL(WELL_KNOWN, named.origin);
	const other = await answering(there);
	return other && staysOn(there, other) ? there : null;
}

const exists = async (host: string): Promise<boolean> => (await Promise.all([dns(host, "A"), dns(host, "AAAA")])).some((found) => found.length > 0);

const SMTP_MAX = 4;

/** One entry for each reading server, the first found first, with the sending servers every source named for it. */
export function merged(found: readonly MailServers[]): MailServers[] {
	const byHost = new Map<string, MailServers>();
	for (const one of found) {
		const kept = byHost.get(one.imap) ?? { imap: one.imap, smtp: [], local: false };
		const more = one.smtp.filter((smtp) => !kept.smtp.some((have) => have.host === smtp.host && have.port === smtp.port));
		byHost.set(one.imap, { imap: one.imap, smtp: [...kept.smtp, ...more].slice(0, SMTP_MAX), local: kept.local || one.local });
	}
	return [...byHost.values()];
}

/**
 * Where a domain's IMAP and SMTP servers may be, most certain first: its own SRV records (RFC 6186, RFC 8314), the list mail
 * clients share, by the domain and by who takes its mail (a domain hosted at a mail provider), then the names most servers have.
 * Only hosts that exist are returned.
 */
export async function mailServersOf(address: string): Promise<MailServers[]> {
	const domain = domainOf(address);
	const [imaps, submissions, submission, listed, mx] = await Promise.all([
		service(`_imaps._tcp.${domain}`, IMAPS_PORT),
		service(`_submissions._tcp.${domain}`, SMTPS_PORT),
		service(`_submission._tcp.${domain}`, SUBMISSION_PORT),
		autoconfig(domain),
		exchangers(domain),
	]);
	const found: MailServers[] = [];
	const sending = [...submissions.map((host) => smtpOn(host, SMTPS_PORT)), ...submission.map((host) => smtpOn(host, SUBMISSION_PORT))];
	if (imaps[0]) found.push({ imap: imaps[0], smtp: sending.length > 0 ? sending : bothPorts(imaps[0]), local: false });
	if (listed) found.push(listed);
	const provider = mx[0] ? providerOf(mx[0]) : null;
	const hosted = provider && provider !== domain ? await autoconfig(provider) : null;
	if (hosted) found.push(hosted);
	for (const [imap, smtp] of [[`imap.${domain}`, `smtp.${domain}`], [`mail.${domain}`, `mail.${domain}`], ...(mx[0] ? [[mx[0], mx[0]]] : [])] as [string, string][]) {
		found.push({ imap, smtp: bothPorts(smtp), local: false });
	}
	const unique = merged(found.filter((one) => mailHost(one.imap) !== null)).slice(0, CANDIDATES_MAX);
	const there = await Promise.all(unique.map((one) => exists(one.imap)));
	return unique.filter((_, index) => there[index]);
}
