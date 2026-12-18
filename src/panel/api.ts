// /api/panel: what the panel app reads and changes for the signed-in person. Its types reach the app as `PanelApi`; the
// answers' names are in types.ts. This file holds the person's own state and switches; the lists are in routes/ beside it.
import { Hono } from "hono";
import * as z from "zod";
import { deleteAccount, isPaused, linkedProviders, setPaused, unlinkProvider } from "../auth/account.ts";
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import { KEY_AGENTS_MAX } from "../auth/agent-keys.ts";
import { ASK_DAYS, waitingCount } from "../asks/store.ts";
import { authFor, providersOn } from "../auth/auth.ts";
import { type Env, nowSeconds } from "../core/env.ts";
import { SEND_PER_DAY } from "../grants/rules.ts";
import { mailOn } from "../mail/send.ts";
import { MAILBOXES_MAX } from "../mailboxes/limits.ts";
import { mailSignInsOn } from "../mailboxes/oauth/places.ts";
import { PROVIDERS, type Provider } from "../auth/providers.ts";
import { callsToday } from "../guards/quota.ts";
import { recent, signedIn } from "../auth/session.ts";
import { activityRoutes } from "./routes/activity.ts";
import { agentRoutes } from "./routes/agents.ts";
import { askRoutes } from "./routes/asks.ts";
import { domainSendingRoutes } from "./routes/domain-sending.ts";
import { domainSetupRoutes } from "./routes/domain-setup.ts";
import { domainRoutes } from "./routes/domains.ts";
import { inboxRoutes } from "./routes/inboxes.ts";
import { mailboxRoutes } from "./routes/mailboxes.ts";
import { countsOf } from "./queries/counts.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./routes/http.ts";
import { managerRoutes } from "./routes/managers.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { sessionRoutes } from "./routes/sessions.ts";
import { telegramRoutes } from "./routes/telegram.ts";
import { telegramState } from "../telegram/link.ts";
import type { PanelState } from "./types.ts";

const PAUSE = z.object({ paused: z.boolean() });
const SURE = z.object({ sure: z.literal(true) });

/** A provider this Mailvalet takes, from the path; null for anything else. */
const providerOf = (env: Env, asked: string): Provider | null => PROVIDERS.find((one) => one === asked && providersOn(env).includes(one)) ?? null;

/** The panel's routes, one chain so the panel app (web/src/lib/api.ts) reads their types as `PanelApi`. */
export const panelApi = new Hono<PanelEnv>()
	.use("*", signedIn)
	.route("/", mailboxRoutes)
	.route("/", inboxRoutes)
	.route("/", domainRoutes)
	.route("/", domainSetupRoutes)
	.route("/", domainSendingRoutes)
	.route("/", agentRoutes)
	.route("/", askRoutes)
	.route("/", activityRoutes)
	.route("/", managerRoutes)
	.route("/", telegramRoutes)
	.route("/", sessionRoutes)
	.route("/", notificationRoutes)
	.get("/state", async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		const db = c.env.DB;
		const [counts, paused, usage, waiting, linked, telegram] = await Promise.all([countsOf(db, user.id, now), isPaused(db, user.id), callsToday(c.env, user.id, now), waitingCount(db, user.id, now), linkedProviders(db, user.id), telegramState(c.env, user.id)]);
		const state: PanelState = {
			me: { email: user.email },
			signIn: providersOn(c.env).map((provider) => ({ provider, linked: linked.includes(provider) })),
			mailSignIn: mailSignInsOn(c.env),
			paused,
			usage,
			counts,
			waiting,
			mcpUrl: `${c.env.PUBLIC_URL}/mcp`,
			noticesByMail: mailOn(c.env),
			telegram,
			limits: { mailboxes: MAILBOXES_MAX, keyAgents: KEY_AGENTS_MAX, sendsPerDay: SEND_PER_DAY, askDays: ASK_DAYS, activityDays: ACTIVITY_DAYS },
		};
		return c.json(state);
	})
	/** Starts linking the person's account at a provider: the panel goes to `url`, and the provider sends them back to Settings. */
	.post("/sign-in/:provider", recent, async (c) => {
		const provider = providerOf(c.env, c.req.param("provider"));
		if (!provider) return c.json(NOT_FOUND, 404);
		const started = await (await authFor(c.env)).api.linkSocialAccount({
			headers: c.req.raw.headers,
			body: { provider, callbackURL: "/panel/settings", errorCallbackURL: "/panel/settings?link=failed" },
			returnHeaders: true,
		});
		// The state cookie the provider's answer is checked against.
		for (const cookie of started.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
		return c.json({ url: started.response.url });
	})
	.delete("/sign-in/:provider", recent, async (c) => {
		const provider = providerOf(c.env, c.req.param("provider"));
		const userId = c.get("user").id;
		if (!provider) return c.json(NOT_FOUND, 404);
		if (!(await unlinkProvider(c.env.DB, userId, provider, mailOn(c.env), providersOn(c.env)))) {
			if (!(await linkedProviders(c.env.DB, userId)).includes(provider)) return c.json(NOT_FOUND, 404);
			return c.json(refuse("last_sign_in", "Connect another sign-in method before disconnecting this one."), 409);
		}
		return c.body(null, 204);
	})
	.post("/pause", body(PAUSE), async (c) => {
		const sent = c.req.valid("json");
		await setPaused(c.env.DB, c.get("user").id, sent.paused, nowSeconds());
		return c.body(null, 204);
	})
	.post("/delete-account", recent, body(SURE), async (c) => {
		const ended = await (await authFor(c.env)).api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
		await deleteAccount(c.env, c.get("user").id, c.get("user").email);
		// The answer carries the cleared session cookies, so the browser is signed out too.
		for (const cookie of ended.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
		return c.body(null, 204);
	});

export type PanelApi = typeof panelApi;
