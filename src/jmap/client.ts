// One mailbox's JMAP connection (RFC 8620). The password goes to the mail server's own origin and nowhere else: a redirect or an
// address in the session that leaves that origin is refused.
import { base64 } from "@better-auth/utils/base64";
import { jsonWithin } from "../core/bounded.ts";
import { MailServerError } from "../mail/server.ts";

export const CAPABILITY = {
	core: "urn:ietf:params:jmap:core",
	mail: "urn:ietf:params:jmap:mail",
	submission: "urn:ietf:params:jmap:submission",
} as const;

/** What a call needs: where the server answers, the mail account, and the Authorization header. `sessionUrl`: read again to write whole mails (deliver.ts). */
export type Conn = { apiUrl: string; downloadUrl: string; accountId: string; auth: string; sessionUrl?: string };

export type Session = { apiUrl: string; downloadUrl: string; uploadUrl: string; accountId: string; sendsMail: boolean };

export function basicAuth(username: string, secret: string): string {
	return `Basic ${base64.encode(`${username}:${secret}`)}`;
}

const IP_LITERAL = /^(\d{1,3}\.){3}\d{1,3}$|^\[.*\]$/;

/** A server address we will send a password to: https, a host name, the usual port, no login in the URL. */
export function serverUrl(text: string): URL | null {
	if (!URL.canParse(text)) return null;
	const url = new URL(text);
	const named = url.hostname.includes(".") && !IP_LITERAL.test(url.hostname) && !url.hostname.endsWith(".local") && !url.hostname.endsWith(".internal");
	return url.protocol === "https:" && named && url.port === "" && url.username === "" && url.password === "" ? url : null;
}

const MAX_HOPS = 3;
/** How long a mail server has to answer one request. One that never does would hold the call, and the watcher's run, for good. */
const ANSWER_MS = 30_000;
/** The most bytes read of a session resource, and of the answer to one request: a page of whole mails fits, an answer without end does not. */
const SESSION_BYTES_MAX = 1_000_000;
const ANSWER_BYTES_MAX = 32_000_000;

/** GET that follows redirects only inside the first URL's origin, so the Authorization header never leaves it. */
async function getJson(first: URL, auth: string): Promise<unknown> {
	let at = first;
	for (let hop = 0; hop <= MAX_HOPS; hop++) {
		const response = await fetch(at, { headers: { authorization: auth, accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(ANSWER_MS) }).catch(() => null);
		if (!response) throw new MailServerError("unreachable", "The mail server did not answer.");
		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.get("location");
			const next = location && URL.canParse(location, at) ? new URL(location, at) : null;
			if (!next || next.origin !== first.origin) throw new MailServerError("unreachable", "The mail server sent us to another address.");
			at = next;
			continue;
		}
		if (response.status === 401 || response.status === 403) throw new MailServerError("refused", "The mail server did not take the password.");
		if (!response.ok) throw new MailServerError("unreachable", `The mail server answered HTTP ${response.status}.`);
		const session = await jsonWithin(response, SESSION_BYTES_MAX);
		if (session === null) throw new MailServerError("unreachable", "The mail server's answer is not JMAP.");
		return session;
	}
	throw new MailServerError("unreachable", "The mail server redirects too often.");
}

type RawSession = {
	apiUrl?: unknown;
	downloadUrl?: unknown;
	uploadUrl?: unknown;
	primaryAccounts?: Record<string, unknown>;
	accounts?: Record<string, { accountCapabilities?: Record<string, unknown> }>;
};

const sameOrigin = (value: unknown, origin: string): string | null => (typeof value === "string" && URL.canParse(value) && new URL(value).origin === origin ? value : null);

/** Signs in at the session resource and reads where calls go. A server whose files live on another origin gets no downloads. */
export async function openSession(sessionUrl: URL, auth: string): Promise<Session> {
	const raw = (await getJson(sessionUrl, auth)) as RawSession;
	const apiUrl = sameOrigin(raw.apiUrl, sessionUrl.origin);
	if (!apiUrl && typeof raw.apiUrl === "string") throw new MailServerError("unreachable", "The mail server takes calls on another address, and the password goes only to the one you chose. Give that other server's name.");
	const accountId = raw.primaryAccounts?.[CAPABILITY.mail];
	if (!apiUrl || typeof accountId !== "string") throw new MailServerError("unreachable", "The mail server's answer names no mail account on its own address.");
	const capabilities = raw.accounts?.[accountId]?.accountCapabilities ?? {};
	return { apiUrl, downloadUrl: sameOrigin(raw.downloadUrl, sessionUrl.origin) ?? "", uploadUrl: sameOrigin(raw.uploadUrl, sessionUrl.origin) ?? "", accountId, sendsMail: CAPABILITY.submission in capabilities };
}

export type Invocation = [name: string, args: Record<string, unknown>, id: string];
/** Each call's answer, by the id the call gave itself. */
export type Answers = Record<string, Record<string, unknown>>;

/** A reference to an earlier call's answer in the same request (RFC 8620 3.7). */
export const resultOf = (id: string, name: string, path: string) => ({ resultOf: id, name, path });

/** Runs the calls in order in one request; `accountId` is added to each. The first call that ends in an error ends it. */
export async function call(conn: Conn, calls: Invocation[], using: readonly string[] = [CAPABILITY.core, CAPABILITY.mail]): Promise<Answers> {
	const methodCalls = calls.map(([name, args, id]) => [name, { accountId: conn.accountId, ...args }, id]);
	const response = await fetch(conn.apiUrl, {
		method: "POST",
		headers: { authorization: conn.auth, accept: "application/json", "content-type": "application/json" },
		body: JSON.stringify({ using, methodCalls }),
		redirect: "manual",
		signal: AbortSignal.timeout(ANSWER_MS),
	}).catch(() => null);
	if (!response) throw new MailServerError("unreachable", "The mail server did not answer.");
	if (response.status === 401 || response.status === 403) throw new MailServerError("refused", "The mail server did not take the password.");
	if (response.status === 400) {
		const problem = (await jsonWithin(response, SESSION_BYTES_MAX)) as { type?: unknown; detail?: unknown } | null;
		if (problem?.type === "urn:ietf:params:jmap:error:unknownCapability") {
			throw new MailServerError("method", "The mail server refused the call.", "unknownCapability", typeof problem.detail === "string" ? problem.detail : null);
		}
	}
	if (!response.ok) throw new MailServerError("unreachable", `The mail server answered HTTP ${response.status}.`);
	const body = (await jsonWithin(response, ANSWER_BYTES_MAX)) as { methodResponses?: [string, Record<string, unknown>, string][] } | null;
	if (!body?.methodResponses) throw new MailServerError("unreachable", "The mail server's answer is not JMAP.");
	const answers: Answers = {};
	for (const [name, args, id] of body.methodResponses) {
		// The error of a second answer (below) is its own: what the first did, such as a mail sent, is done.
		if (name === "error" && id in answers) continue;
		if (name === "error") throw new MailServerError("method", "The mail server refused the call.", String(args.type), `It said: ${String(args.description ?? args.type)}.`);
		// A set call may answer twice under one id (EmailSubmission/set with onSuccessUpdateEmail): the first is its own, the
		// second is kept as `<id>+`.
		answers[id in answers ? `${id}+` : id] = args;
	}
	return answers;
}

/** One file of the mailbox, by its blob id. */
export async function download(conn: Conn, blobId: string, name: string, type: string): Promise<Response> {
	if (!conn.downloadUrl) throw new MailServerError("unreachable", "This mail server keeps files on another address, which Mailvalet does not read.");
	const url = conn.downloadUrl
		.replace("{accountId}", encodeURIComponent(conn.accountId))
		.replace("{blobId}", encodeURIComponent(blobId))
		.replace("{name}", encodeURIComponent(name))
		.replace("{type}", encodeURIComponent(type));
	// The limit is on the start of the answer: the file itself is read as slowly as whoever downloads it.
	const starting = new AbortController();
	const limit = setTimeout(() => starting.abort(), ANSWER_MS);
	const response = await fetch(url, { headers: { authorization: conn.auth }, redirect: "manual", signal: starting.signal }).catch(() => null);
	clearTimeout(limit);
	if (!response?.ok) throw new MailServerError(response?.status === 401 ? "refused" : "unreachable", "The mail server did not give the file.");
	return response;
}
