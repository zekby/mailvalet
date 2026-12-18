// /panel: the React app in web/, built into public/_panel. Every /panel path answers with its one page; the app routes from
// there and reads /api/panel.
import { Hono } from "hono";
import type { Env } from "../core/env.ts";
import { type SignedIn, signedIn } from "../auth/session.ts";

/** The assets binding serves a folder's index.html at the folder's address. */
const APP_PAGE = "/_panel/";

export const panel = new Hono<{ Bindings: Env; Variables: { user: SignedIn } }>();
panel.use("*", signedIn);

panel.get("*", async (c) => {
	const page = await c.env.ASSETS.fetch(new URL(APP_PAGE, c.req.url));
	// A fresh response: the page must not be cached past a sign out, and an asset's own headers cannot be changed.
	return new Response(page.body, { status: page.status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
});
