// Pages that need a signed-in person send everyone else to /sign-in, then back.
import type { Context, MiddlewareHandler } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { maySignIn } from "./allow.ts";
import { authFor } from "./auth.ts";
import { type Env, nowSeconds } from "../core/env.ts";

/** `since`: when this sign-in happened, in seconds. */
export type SignedIn = { id: string; email: string; since: number };

/** How old a sign-in may be for what an open browser must not be enough for: a new key, a new way in, sending without asking, the end of the account. */
export const RECENT_MINUTES = 15;
export const SIGN_IN_AGAIN = { error: "sign_in_again", said: `For this, sign in again first: it takes a sign-in from the last ${RECENT_MINUTES} minutes.` };

export const isRecent = (user: SignedIn, now: number): boolean => now >= user.since && now - user.since <= RECENT_MINUTES * 60;

/** Where a sign-in may end: a path of this site, as the address a browser would go to. Null for anything that leaves it. */
function onSite(asked: string, site: string): string | null {
	if (!asked.startsWith("/") || !URL.canParse(asked, site)) return null;
	const base = new URL(site);
	const url = new URL(asked, base);
	if (url.origin !== base.origin) return null;
	const path = url.pathname + url.search + url.hash;
	// A browser reads the Location header by itself: "//host" and "/\host" name another site there, and a path the parser
	// rewrote may have become one. So the answer is read once more, as the header will be, and must still be this site.
	if (path.startsWith("//") || path.includes("\\")) return null;
	return new URL(path, base).href === url.href ? path : null;
}

/** Only a path on this site (`site`: PUBLIC_URL) may follow a sign-in: "//evil", "/\evil", "/.//evil" and "/<tab>/evil" give the fallback. */
export function safeNext(asked: string | undefined, site: string, fallback = "/panel"): string {
	return (asked === undefined ? null : onSite(asked, site)) ?? fallback;
}

/** A redirect that also carries the cookies better-auth set (its sign-in state, a new session, or the cleared one). */
export function redirectWith(location: string, from: Headers): Response {
	const headers = new Headers({ location });
	for (const cookie of from.getSetCookie()) headers.append("set-cookie", cookie);
	return new Response(null, { status: 302, headers });
}

export async function userOf(env: Env, headers: Headers): Promise<SignedIn | null> {
	// No session cookie, no database read: public pages stay cheap for visitors.
	if (!headers.get("cookie")?.includes("session_token")) return null;
	const session = await (await authFor(env)).api.getSession({ headers });
	// A session made before the address left SIGN_IN_ALLOW opens nothing after.
	if (!session || !maySignIn(env, session.user.email)) return null;
	return { id: session.user.id, email: session.user.email, since: Math.floor(new Date(session.session.createdAt).getTime() / 1000) };
}

/**
 * A form our own pages posted, and nothing another site's page posted with the person's cookies: Sec-Fetch-Site same-origin, or our Origin.
 * Our Referrer-Policy no-referrer makes browsers send "Origin: null" on a form post, so Sec-Fetch-Site is what passes.
 */
export const fromOurPages = csrf();

/** The form a page posted. A body that is no form is the sender's mistake: 400 (src/pages/errors.tsx), not a failure of ours. */
export const formOf = (c: Context): Promise<FormData> =>
	c.req.formData().catch(() => {
		throw new HTTPException(400);
	});

/** A signed-in person, and for a change, one asked from our own pages: csrf throws HTTPException 403 otherwise (src/pages/errors.tsx). */
export const signedIn: MiddlewareHandler<{ Bindings: Env; Variables: { user: SignedIn } }> = async (c, next) => {
	await fromOurPages(c, async () => {});
	const user = await userOf(c.env, c.req.raw.headers);
	if (!user) {
		const url = new URL(c.req.url);
		return c.redirect(`/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`);
	}
	c.set("user", user);
	await next();
};

/** After `signedIn`: the sign-in is a recent one, or the answer is 403 `sign_in_again` and the panel sends the person to /sign-in?again=1. */
export const recent: MiddlewareHandler<{ Bindings: Env; Variables: { user: SignedIn } }> = async (c, next) => {
	if (!isRecent(c.get("user"), nowSeconds())) return c.json(SIGN_IN_AGAIN, 403);
	await next();
};
