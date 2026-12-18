// /api/panel/notifications: how the person hears of sends waiting, mailboxes to connect again and domains that lapsed: switches for
// mail, and their signed HTTPS webhook (src/notifications/). The webhook's secret is answered once, when it is set; then its host only.
import { Hono } from "hono";
import * as z from "zod";
import { isRecent, SIGN_IN_AGAIN } from "../../auth/session.ts";
import { type Env, nowSeconds } from "../../core/env.ts";
import { mayTry } from "../../guards/attempts.ts";
import { mailOn } from "../../mail/send.ts";
import { hookUrl, postNotice, URL_MAX } from "../../notifications/hook.ts";
import { dropHook, hookOf, mailSwitches, setHook, setMailSwitches } from "../../notifications/settings.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";
import type { Notifications, NotificationsSet, NotifyTest } from "../types.ts";

/** Test posts one person may send an hour. */
const TESTS_AN_HOUR = 10;

/** The mail switches given change. `webhook`: the address to post to, set with a new secret; it takes a recent sign-in. */
export const NOTIFICATIONS = z.object({ asks: z.boolean().optional(), reconnect: z.boolean().optional(), domains: z.boolean().optional(), webhook: z.string().max(URL_MAX).optional() });

async function viewOf(env: Env, userId: string): Promise<Notifications> {
	const [mail, hook] = await Promise.all([mailSwitches(env.DB, userId), hookOf(env, userId)]);
	return { mail, byMail: mailOn(env), webhook: hook ? { host: new URL(hook.url).host, since: hook.since } : null };
}

export const notificationRoutes = new Hono<PanelEnv>()
	.get("/notifications", async (c) => c.json((await viewOf(c.env, c.get("user").id)) satisfies Notifications))
	.put("/notifications", body(NOTIFICATIONS), async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		const { webhook, ...mail } = c.req.valid("json");
		let secret: string | null = null;
		if (webhook !== undefined) {
			if (!isRecent(user, now)) return c.json(SIGN_IN_AGAIN, 403);
			const url = hookUrl(webhook);
			if (!url) return c.json(refuse("bad_url", "Give an https address on a public host name, like https://hooks.example.com/mailvalet."), 400);
			secret = await setHook(c.env, user.id, url, now);
		}
		await setMailSwitches(c.env.DB, user.id, mail);
		return c.json({ view: await viewOf(c.env, user.id), secret } satisfies NotificationsSet);
	})
	.delete("/notifications/webhook", async (c) => {
		if (!(await dropHook(c.env.DB, c.get("user").id))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	})
	.post("/notifications/test", async (c) => {
		const user = c.get("user");
		const hook = await hookOf(c.env, user.id);
		if (!hook) return c.json(NOT_FOUND, 404);
		if (!(await mayTry(c.env.DB, `notify-test:${user.id}`, TESTS_AN_HOUR, nowSeconds()))) return c.json(refuse("slow_down", "Too many tests. Wait an hour and try again."), 429);
		const posted = await postNotice(c.env, hook, { kind: "test" });
		if ("error" in posted) return c.json(refuse("unreachable", "The webhook did not answer in time."), 502);
		return c.json(posted satisfies NotifyTest);
	});
