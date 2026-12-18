// The Worker: sign-in, the panel and its API, the MCP endpoints of agents and of managers, short-lived file links, the Telegram
// webhook, and the gate of agent inboxes (src/gate/): Cloudflare Email Routing, and the HTTP doors of /api/inbound. The public
// pages are static files (src/pages/public.tsx); a request for one never reaches this code.
import { withSentry } from "@sentry/cloudflare";
import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { authFor } from "./auth/auth.ts";
import { type Env, nowSeconds } from "./core/env.ts";
import { watch } from "./events/watch.ts";
import { inboundRoutes } from "./gate/doors/routes.ts";
import { CLOUDFLARE_CHECK } from "./gate/inbound.ts";
import { receive } from "./gate/receive.ts";
import { recheckDomains } from "./domains/sweep.ts";
import { serveFile } from "./mail/files.ts";
import { ALL_REGISTRATIONS_AN_HOUR, forEveryone, perIp } from "./guards/limits.ts";
import { logFailure, sentryOptions, TryLater } from "./core/logs.ts";
import { countRegistration } from "./core/metrics.ts";
import { secured } from "./core/secure-headers.ts";
import { notSetUp } from "./core/setup.ts";
import { manageRoute } from "./manage/route.ts";
import { mcpRoute } from "./mcp/route.ts";
import { account } from "./pages/account.tsx";
import { connect } from "./pages/connect.ts";
import { consent } from "./pages/consent.tsx";
import { failed, notFound } from "./pages/errors.tsx";
import { panel } from "./pages/panel.ts";
import { panelApi } from "./panel/api.ts";
import { sweep } from "./guards/sweep.ts";
import { ensureBot, telegramOn, WEBHOOK_PATH } from "./telegram/bot.ts";
import { followAsks } from "./telegram/follow.ts";
import { telegramWebhook } from "./telegram/webhook.ts";

const app = new Hono<{ Bindings: Env }>();
// First, before sign-in or an agent is reached: a copy that is not set up says which settings it lacks, by name, and does nothing else.
app.use("*", async (c, next) => {
	const wrong = notSetUp(c.env);
	if (wrong.length === 0) return next();
	return c.text(`This copy of Mailvalet is not set up. Missing or wrong: ${wrong.join(", ")}.`, 503);
});
// What this code answers is one person's, or a setting of this copy: no browser and no proxy keeps it past the request. An answer
// that names its own caching (the sign-in library's public keys and metadata) keeps what it says.
app.use("*", async (c, next) => {
	await next();
	if (!c.res.headers.has("cache-control") || !c.req.path.startsWith("/api/auth/")) c.header("Cache-Control", "no-store");
});
// Page heads read PUBLIC_URL from the request being answered (src/pages/ui/layout.tsx), and mail goes out after the answer (src/core/later.ts).
app.use("*", contextStorage());
app.use("*", secured);

// Anyone may register an agent, so registrations are limited per IP address and for everyone together.
app.post("/api/auth/oauth2/register", perIp((env) => env.REGISTER_LIMIT), forEveryone("register", ALL_REGISTRATIONS_AN_HOUR), countRegistration);
app.on(["GET", "POST"], "/api/auth/*", async (c) => (await authFor(c.env)).handler(c.req.raw));
app.get("/.well-known/*", async (c) => (await authFor(c.env)).handler(c.req.raw));

app.post("/mcp", (c) => mcpRoute(c.env)(c.req.raw));
app.on(["GET", "DELETE"], "/mcp", (c) => c.text("Method Not Allowed", 405, { allow: "POST" }));
// A manager's own endpoint and key (src/manage/): what changes access shares neither with what reads mail.
app.post("/mcp/manage", (c) => manageRoute(c.env)(c.req.raw));
app.on(["GET", "DELETE"], "/mcp/manage", (c) => c.text("Method Not Allowed", 405, { allow: "POST" }));

app.get("/file/:token", (c) => serveFile(c.env, c.req.param("token"), nowSeconds()));

// The person's Telegram chat (src/telegram/README.md): only Telegram, with the webhook's secret, is heard here.
app.post(WEBHOOK_PATH, telegramWebhook);

app.route("/consent", consent);
app.route("/connect", connect);
app.route("/panel", panel);
app.route("/api/panel", panelApi);
// Mail an own domain's relay, Resend account or this copy's MTA hands to the gate (src/gate/doors/).
app.route("/api/inbound", inboundRoutes);
app.route("/", account);
app.notFound(notFound);
app.onError(failed);

/** The cron of the daily sweep (wrangler.jsonc `triggers`); every other tick is the watcher's. */
const SWEEP_CRON = "17 3 * * *";

/** The Worker without error reporting around it: what the tests call. */
export const handlers = {
	fetch: app.fetch,
	// Awaited, so a run that fails is reported before it ends.
	scheduled: async (event, env) => {
		if (notSetUp(env).length > 0) return;
		if (event.cron === SWEEP_CRON) {
			await sweep(env.DB, nowSeconds(), env).catch((error: unknown) => logFailure("sweep_failed", error));
			// Proven domains checked again in DNS, so a proof taken away lapses even when nobody opens the panel.
			await recheckDomains(env, nowSeconds()).catch((error: unknown) => logFailure("domain_recheck_failed", error));
			// The bot's webhook and profile, set again each day: a copy that moved or a profile changed in BotFather comes back.
			if (telegramOn(env)) await ensureBot(env).catch((error: unknown) => logFailure("telegram_setup_failed", error));
		} else {
			await watch(env, nowSeconds()).catch((error: unknown) => logFailure("watch_failed", error));
			await followAsks(env, nowSeconds()).catch((error: unknown) => logFailure("telegram_follow_failed", error));
		}
	},
	// A mail for an agent inbox. A refusal is a permanent SMTP rejection; a throw is a temporary failure the sender tries again.
	email: async (message, env) => {
		const inbound = { to: message.to, raw: message.raw, size: message.rawSize, door: { kind: "cloudflare" } as const, sender: CLOUDFLARE_CHECK };
		const received = await receive(env, inbound, nowSeconds());
		if ("reject" in received) message.setReject(received.reject);
		if ("retry" in received) throw new TryLater(received.retry);
	},
} satisfies ExportedHandler<Env>;

// A copy: withSentry wraps the handlers of the object it is given, in place.
export default withSentry(sentryOptions, { ...handlers });
