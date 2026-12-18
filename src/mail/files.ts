// A short-lived link to one attached file. The link is the sealed name of the file (mailbox, mail, blob, type, end time) and of
// the grant it was made under, so it opens that file for whoever holds it until it ends, and nothing else. At each use the grant
// is read again and the mail is checked against it again: the link opens only what the agent could still read itself. The file
// passes through; it is never stored.
import { base64, base64Url } from "@better-auth/utils/base64";
import { open, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { MailServerError } from "./server.ts";
import { isPaused } from "../auth/account.ts";
import { allows } from "../grants/rules.ts";
import { type GrantedMailbox, grantedMailboxes } from "../grants/store.ts";
import { withServer } from "../mailboxes/store.ts";
import { needsHeaders, readable } from "../tools/view.ts";

export const LINK_MINUTES = 10;
export const FILE_BYTES_MAX = 25_000_000;
/** The seal's context: a file link never opens as a mailbox password, and the other way round. */
const CONTEXT = "file-link";

/** m: mailbox, i: mail, b: blob, n: name, t: type, e: end time, u: person, c: agent, g: the grant's revision. */
type Named = { m: string; i: string; b: string; n: string; t: string; e: number; u: string; c: string; g: string };

const toUrlSafe = (sealed: string): string => base64Url.encode(base64.decode(sealed), { padding: false });
const fromUrlSafe = (token: string): string => base64.encode(base64Url.decode(token));

export type Linked = { mailId: string; blobId: string; name: string; type: string };

/** `box`: the granted mailbox as the call that asks for the link holds it. */
export async function fileLink(env: Env, caller: { userId: string; clientId: string }, box: Pick<GrantedMailbox, "id" | "revision">, file: Linked, now: number): Promise<string> {
	const named: Named = { m: box.id, i: file.mailId, b: file.blobId, n: file.name, t: file.type, e: now + LINK_MINUTES * 60, u: caller.userId, c: caller.clientId, g: box.revision };
	const sealed = await seal(await tokenKey(env.TOKEN_KEY), JSON.stringify(named), CONTEXT);
	return `${env.PUBLIC_URL}/file/${toUrlSafe(sealed)}`;
}

const gone = (): Response => new Response("This link has ended. Ask the agent for a new one.", { status: 404 });

/** GET /file/:token: the file as a download. Always an attachment of an opaque type, so nothing a sender attached runs on this site. */
export async function serveFile(env: Env, token: string, now: number): Promise<Response> {
	const started = Math.floor(Date.now() / 1000);
	const clock = () => now + Math.max(0, Math.floor(Date.now() / 1000) - started);
	let named: Named;
	try {
		named = JSON.parse(await open(await tokenKey(env.TOKEN_KEY), fromUrlSafe(token), CONTEXT)) as Named;
	} catch {
		return gone();
	}
	if (named.e <= now) return gone();
	// The link lives only as long as the agent's access as it was: a pause, a taken-back grant, or any change to the grant ends it.
	if (await isPaused(env.DB, named.u)) return gone();
	const box = (await grantedMailboxes(env, named.u, named.c, now)).find((one) => one.id === named.m && one.error === null);
	if (!box || box.revision !== named.g || !allows(box.level, box.rules, "read")) return gone();
	try {
		const file = await withServer(env, box, async (server) => {
			// The mail as it is now: still one the grant shows (it may have been moved, or grown too old for the rules), still holding this file.
			const [shape, [mail]] = await Promise.all([server.shape(), server.fulls([named.i], needsHeaders(box.rules))]);
			if (!mail || mail.id !== named.i || !mail.attachments.some((part) => part.blobId === named.b && part.size <= FILE_BYTES_MAX)) return null;
			if (!readable(box.rules, mail, shape.folders, clock(), env.MAIL_FROM)) return null;
			const content = await server.download(named.b, named.n, named.t);
			const [paused, granted] = await Promise.all([isPaused(env.DB, named.u), grantedMailboxes(env, named.u, named.c, clock())]);
			const current = granted.find((item) => item.id === box.id && item.error === null && item.authRevision === box.authRevision && item.revision === named.g);
			const at = clock();
			if (!paused && current && named.e > at && (current.expiresAt === null || current.expiresAt > at) && allows(current.level, current.rules, "read") && readable(current.rules, mail, shape.folders, at, env.MAIL_FROM)) return content;
			await content.body?.cancel().catch(() => undefined);
			return null;
		});
		if (!file) return gone();
		const name = named.n.replace(/[^\w.\- ]/g, "_");
		return new Response(file.body, {
			headers: {
				"content-type": "application/octet-stream",
				"content-disposition": `attachment; filename="${name}"`,
				"x-content-type-options": "nosniff",
				"cache-control": "no-store",
				"content-security-policy": "default-src 'none'; sandbox",
			},
		});
	} catch (error) {
		if (error instanceof MailServerError) return gone();
		throw error;
	}
}
