// /api/panel/domains/:id: how an own domain gets its mail (src/domains/setup.ts), links to where its records are set
// (src/domains/connect.ts), and the setup in the person's own Cloudflare with a one-time token (src/domains/cloudflare-setup.ts).
// A relay's secret is answered once, when it is made; the token is never answered. Browser only: no manager's tool.
import { Hono } from "hono";
import { nowSeconds } from "../../core/env.ts";
import { CLOUDFLARE_BODY, type CloudflareSetError, setUpCloudflare } from "../../domains/cloudflare-setup.ts";
import { connectOf } from "../../domains/connect.ts";
import { PROVIDER_BODY, setProvider } from "../../domains/setup.ts";
import { domainView } from "../../domains/store.ts";
import { mayTry } from "../../guards/attempts.ts";
import type { DomainCloudflareSet, DomainProviderSet } from "../types.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";
import { CHECKS_AN_HOUR, checkKey, SLOW_DOWN } from "./domains.ts";

/** Provider changes and Cloudflare setups one person may make an hour: each may make things in their Resend or Cloudflare account. */
const SETUPS_AN_HOUR = 20;
const setupKey = (userId: string): string => `domain-setup:${userId}`;
const TOO_MANY = refuse("slow_down", "Too many changes this hour. Try again later.");

/** The status of a Cloudflare setup that stopped: Cloudflare down, a catch-all to agree to replace, or a refusal. */
const CLOUDFLARE_STATUS: Partial<Record<CloudflareSetError, 409 | 502>> = { cloudflare_down: 502, catch_all_in_use: 409 };

export const domainSetupRoutes = new Hono<PanelEnv>()
	.put("/domains/:id/provider", body(PROVIDER_BODY), async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, setupKey(user.id), SETUPS_AN_HOUR, now))) return c.json(TOO_MANY, 429);
		const set = await setProvider(c.env, user.id, c.req.param("id"), c.req.valid("json"), now);
		if ("error" in set) return set.error === "not_found" ? c.json(NOT_FOUND, 404) : c.json(refuse(set.error, set.said), set.error === "provider_down" ? 502 : 422);
		const view = await domainView(c.env, user.id, c.req.param("id"), true);
		return view ? c.json({ view, secret: set.secret } satisfies DomainProviderSet) : c.json(NOT_FOUND, 404);
	})
	.post("/domains/:id/cloudflare", body(CLOUDFLARE_BODY), async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, setupKey(user.id), SETUPS_AN_HOUR, now))) return c.json(TOO_MANY, 429);
		const set = await setUpCloudflare(c.env, user.id, c.req.param("id"), c.req.valid("json"), now);
		if ("error" in set) return set.error === "not_found" ? c.json(NOT_FOUND, 404) : c.json(refuse(set.error, set.said), CLOUDFLARE_STATUS[set.error] ?? 422);
		return c.json(set satisfies DomainCloudflareSet);
	})
	.post("/domains/:id/connect", async (c) => {
		const user = c.get("user");
		if (!(await mayTry(c.env.DB, checkKey(user.id), CHECKS_AN_HOUR, nowSeconds()))) return c.json(SLOW_DOWN, 429);
		const links = await connectOf(c.env, user.id, c.req.param("id"));
		return links ? c.json(links) : c.json(NOT_FOUND, 404);
	});
