// /api/panel/mailboxes: the list, connecting and removing one, and what a mailbox holds on its server.
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import * as z from "zod";
import { isRecent, SIGN_IN_AGAIN } from "../../auth/session.ts";
import { mayTry } from "../../guards/attempts.ts";
import { nowSeconds } from "../../core/env.ts";
import { loosens, OUTREACH, outreachOf } from "../../grants/outreach.ts";
import { sweepAgents } from "../../grants/store.ts";
import { pathOf } from "../../mail/model.ts";
import { setOutreach, storedOutreach } from "../../mail/outreach.ts";
import { MailServerError } from "../../mail/server.ts";
import { connectMailbox } from "../../mailboxes/connect.ts";
import { checkMailbox } from "../../mailboxes/health.ts";
import { CONNECT_SECONDS, connectCookie, startSignIn } from "../../mailboxes/oauth/flow.ts";
import { signInNamed } from "../../mailboxes/oauth/places.ts";
import { forgetSignIn } from "../../mailboxes/oauth/tokens.ts";
import { providerOfDomain } from "../../mailboxes/provider.ts";
import { markMailbox, withServer } from "../../mailboxes/open.ts";
import { mailboxOf, removeMailbox } from "../../mailboxes/store.ts";
import { body, NOT_FOUND, oneOf, PAGE, type PanelEnv, query, refuse, search, WORD, ZONE } from "./http.ts";
import { ADDRESS_MAX, MAILBOXES_ONLY, MAILBOXES_PAGE, MAILBOXES_SORT, mailboxesPage } from "../queries/mailboxes.ts";
import { mailboxNames } from "../queries/names.ts";
import type { ApiError, ConnectError, MailboxesPage, MailboxShape, MailboxTest, Named, ProviderAnswer, SignInStart } from "../types.ts";

/** Mailbox connects one person may try an hour: each one signs in at a mail server with a password they typed. */
const CONNECTS_AN_HOUR = 20;
/** Provider look-ups one person may ask an hour: the connect dialog asks one for each domain typed. */
const PROVIDER_LOOKUPS_AN_HOUR = 120;
/** Live checks one person may ask an hour: each signs in at a mail server. */
const TESTS_AN_HOUR = 30;
const DOMAIN_MAX = 253;

export const CONNECT = z.object({ address: z.email().max(ADDRESS_MAX), password: z.string().min(1).max(500), server: z.string().max(300).optional(), imap: z.string().max(260).optional(), smtp: z.string().max(260).optional(), username: z.string().max(254).optional(), approved: z.string().max(560).optional() });

/** `mailboxId`: the person's mailbox of this address that the sign-in connects again, whatever way it signed in before. */
export const SIGN_IN = z.object({ address: z.email().max(ADDRESS_MAX), mailboxId: WORD });

/** `q` searches addresses. */
export const MAILBOXES_QUERY = z.object({ q: search(ADDRESS_MAX), only: oneOf(MAILBOXES_ONLY), sort: oneOf(MAILBOXES_SORT), page: PAGE, zone: ZONE });
/** `id`: that one alone. `without` (a clientId): not the mailboxes that agent has access to. */
export const NAMES_QUERY = z.object({ q: search(ADDRESS_MAX), id: WORD, without: WORD });

export const mailboxRoutes = new Hono<PanelEnv>()
	.get("/mailboxes", query(MAILBOXES_QUERY), async (c) => {
		const asked = c.req.valid("query");
		const found = await mailboxesPage(c.env.DB, c.get("user").id, { ...asked, only: asked.only ?? null, sort: asked.sort ?? "busiest" }, nowSeconds(), asked.zone);
		return c.json({ ...found, size: MAILBOXES_PAGE } satisfies MailboxesPage);
	})
	.get("/names/mailboxes", query(NAMES_QUERY), async (c) => {
		const asked = c.req.valid("query");
		const found = await mailboxNames(c.env.DB, c.get("user").id, asked.q, asked.id ?? null, asked.without ?? null, nowSeconds());
		return c.json(found satisfies Named[]);
	})
	.get("/provider", query(z.object({ domain: search(DOMAIN_MAX) })), async (c) => {
		const { domain } = c.req.valid("query");
		if (!(await mayTry(c.env.DB, `provider:${c.get("user").id}`, PROVIDER_LOOKUPS_AN_HOUR, nowSeconds()))) return c.json(refuse("slow_down", "Too many look-ups. Wait an hour and try again."), 429);
		return c.json({ provider: await providerOfDomain(domain) } satisfies ProviderAnswer);
	})
	.post("/mailboxes", body(CONNECT), async (c) => {
		const sent = c.req.valid("json");
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, `connect:${user.id}`, CONNECTS_AN_HOUR, now))) return c.json(refuse("slow_down" satisfies ConnectError, "Too many tries. Wait an hour and try again."), 429);
		const connected = await connectMailbox(c.env, user.id, sent, now);
		if ("error" in connected) return c.json({ ...refuse(connected.error satisfies ConnectError, connected.said), ...(connected.error === "confirm" ? { servers: connected.servers } : {}) } satisfies ApiError, 422);
		return c.json({ id: connected.id });
	})
	/** Starts connecting at the provider: the panel goes to `url`, and the provider sends the person back to /connect/:provider/callback. */
	.post("/mailboxes/sign-in/:provider", body(SIGN_IN), async (c) => {
		const provider = signInNamed(c.env, c.req.param("provider"));
		if (!provider) return c.json(NOT_FOUND, 404);
		const user = c.get("user");
		const now = nowSeconds();
		const sent = c.req.valid("json");
		const address = sent.address.trim().toLowerCase();
		// Only a connected mailbox signs in again: an agent inbox has no login of its own.
		const again = sent.mailboxId ? await mailboxOf(c.env.DB, user.id, sent.mailboxId) : null;
		if (sent.mailboxId && (again?.address !== address || again.viaId !== null)) return c.json(NOT_FOUND, 404);
		if (!(await mayTry(c.env.DB, `connect:${user.id}`, CONNECTS_AN_HOUR, now))) return c.json(refuse("slow_down" satisfies ConnectError, "Too many tries. Wait an hour and try again."), 429);
		const started = await startSignIn(c.env, provider, { userId: user.id, address, mailboxId: sent.mailboxId ?? null }, now);
		if (!started) return c.json(NOT_FOUND, 404);
		const secure = new URL(c.env.PUBLIC_URL).protocol === "https:";
		setCookie(c, connectCookie(c.env), started.cookie, { path: "/", httpOnly: true, secure, sameSite: "Lax", maxAge: CONNECT_SECONDS });
		return c.json({ url: started.url } satisfies SignInStart);
	})
	.delete("/mailboxes/:id", async (c) => {
		const user = c.get("user");
		const removed = await removeMailbox(c.env.DB, user.id, c.req.param("id"));
		if (!removed) return c.json(NOT_FOUND, 404);
		await sweepAgents(c.env.DB, user.id, nowSeconds());
		await forgetSignIn(c.env, removed);
		return c.body(null, 204);
	})
	/**
	 * The limits on outreach of a connected mailbox or an agent inbox, all of them at once: one left out is no limit. Loosening them
	 * widens what its agents may send, so it takes a recent sign-in, as saving a `full` grant does.
	 */
	.put("/mailboxes/:id/outreach", body(OUTREACH), async (c) => {
		const user = c.get("user");
		const id = c.req.param("id");
		const limits = c.req.valid("json");
		const stored = await storedOutreach(c.env.DB, user.id, id);
		if (stored === null) return c.json(NOT_FOUND, 404);
		if (!isRecent(user, nowSeconds()) && loosens(outreachOf(stored), limits)) return c.json(SIGN_IN_AGAIN, 403);
		return (await setOutreach(c.env.DB, user.id, id, limits)) ? c.body(null, 204) : c.json(NOT_FOUND, 404);
	})
	.post("/mailboxes/:id/test", async (c) => {
		const user = c.get("user");
		const box = await mailboxOf(c.env.DB, user.id, c.req.param("id"));
		if (!box) return c.json(NOT_FOUND, 404);
		if (!(await mayTry(c.env.DB, `mailbox-test:${user.id}`, TESTS_AN_HOUR, nowSeconds()))) return c.json(refuse("slow_down", "Too many checks. Wait an hour and try again."), 429);
		const checked = await checkMailbox(c.env, box);
		if ("fault" in checked) return c.json(refuse(checked.fault, checked.said), 502);
		return c.json(checked satisfies MailboxTest);
	})
	.get("/mailboxes/:id/shape", async (c) => {
		const box = await mailboxOf(c.env.DB, c.get("user").id, c.req.param("id"));
		if (!box) return c.json(NOT_FOUND, 404);
		try {
			const mail = await withServer(c.env, box, (server) => server.shape());
			const answer: MailboxShape = { folders: mail.folders.map((folder) => ({ id: folder.id, name: pathOf(mail.folders, folder), role: folder.role })), addresses: mail.identities.map((identity) => identity.email) };
			return c.json(answer);
		} catch (error) {
			if (!(error instanceof MailServerError)) throw error;
			if (error.fault === "refused") await markMailbox(c.env.DB, box);
			return c.json(refuse(error.fault, error.whole), 502);
		}
	});
