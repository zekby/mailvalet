// /connect/:provider/callback: where a provider sends the person back after the consent page of a mailbox sign-in
// (src/mailboxes/oauth/flow.ts). It ends on the panel's mailboxes page, which says how it went; the address is not in the URL.
// Without a session it ends there too, never on the sign-in page: its `next` would carry the provider's code into a sign-in.
import { Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import { type Env, nowSeconds } from "../core/env.ts";
import { userOf } from "../auth/session.ts";
import { connectCookie, finishSignIn } from "../mailboxes/oauth/flow.ts";
import { signInNamed } from "../mailboxes/oauth/places.ts";

const MAILBOXES = "/panel/mailboxes";

export const connect = new Hono<{ Bindings: Env }>();

connect.get("/:provider/callback", async (c) => {
	const provider = signInNamed(c.env, c.req.param("provider"));
	const name = connectCookie(c.env);
	const cookie = getCookie(c, name);
	// The start is used once, whatever the answer.
	deleteCookie(c, name, { path: "/", secure: name.startsWith("__Host-") });
	const user = await userOf(c.env, c.req.raw.headers);
	if (!provider || !user) return c.redirect(`${MAILBOXES}?connect=expired`);
	// The provider's description only chooses the refusal's code: the redirect carries that code, never its words.
	const answered = { code: c.req.query("code"), state: c.req.query("state"), error: c.req.query("error"), description: c.req.query("error_description") };
	const finished = await finishSignIn(c.env, provider, user.id, answered, cookie, nowSeconds());
	return c.redirect("id" in finished ? `${MAILBOXES}?connected=1` : `${MAILBOXES}?connect=${finished.error}`);
});
