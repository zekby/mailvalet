// /api/panel/domains/:id: how an own domain gets its mail (src/domains/setup.ts), and links to where its records are set
// (src/domains/connect.ts). A relay's secret is answered once, when it is made. Browser only: no manager's tool.
import { Hono } from "hono";
import { nowSeconds } from "../../core/env.ts";
import { connectOf } from "../../domains/connect.ts";
import { PROVIDER_BODY, setProvider } from "../../domains/setup.ts";
import { domainView } from "../../domains/store.ts";
import { mayTry } from "../../guards/attempts.ts";
import type { DomainProviderSet } from "../types.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";
import { CHECKS_AN_HOUR, checkKey, SLOW_DOWN } from "./domains.ts";

/** Provider changes one person may make an hour: each may make a domain and a webhook in their Resend account. */
const SETUPS_AN_HOUR = 20;

export const domainSetupRoutes = new Hono<PanelEnv>()
	.put("/domains/:id/provider", body(PROVIDER_BODY), async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, `domain-setup:${user.id}`, SETUPS_AN_HOUR, now))) return c.json(refuse("slow_down", "Too many changes this hour. Try again later."), 429);
		const set = await setProvider(c.env, user.id, c.req.param("id"), c.req.valid("json"), now);
		if ("error" in set) return set.error === "not_found" ? c.json(NOT_FOUND, 404) : c.json(refuse(set.error, set.said), set.error === "provider_down" ? 502 : 422);
		const view = await domainView(c.env, user.id, c.req.param("id"), true);
		return view ? c.json({ view, secret: set.secret } satisfies DomainProviderSet) : c.json(NOT_FOUND, 404);
	})
	.post("/domains/:id/connect", async (c) => {
		const user = c.get("user");
		if (!(await mayTry(c.env.DB, checkKey(user.id), CHECKS_AN_HOUR, nowSeconds()))) return c.json(SLOW_DOWN, 429);
		const links = await connectOf(c.env, user.id, c.req.param("id"));
		return links ? c.json(links) : c.json(NOT_FOUND, 404);
	});
