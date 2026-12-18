// /api/panel/domains: the person's own domains for agent inboxes (src/domains/): the list with the copy's shared domains, adding one,
// one with the DNS records it needs, checking its DNS now, and removing one with its inboxes. How a domain gets its mail and sends
// is domain-setup.ts and domain-sending.ts. Browser only: no manager's tool.
import { Hono } from "hono";
import * as z from "zod";
import { nowSeconds } from "../../core/env.ts";
import { checkDomain } from "../../domains/check.ts";
import { CARRIERS, DOMAINS_MAX, provisioningOn, providersOn, SHARED_INBOXES_MAX, SHARED_RECIPIENTS_A_DAY, sharedDomains } from "../../domains/names.ts";
import { ownedDomain, releaseProvider } from "../../domains/setup.ts";
import { addDomain, domainsOf, domainView, removeDomain } from "../../domains/store.ts";
import { sweepAgents } from "../../grants/store.ts";
import { mayTry } from "../../guards/attempts.ts";
import type { Domains } from "../types.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";

/** DNS checks and setup links one person may ask for an hour: each asks the resolver a few times. */
export const CHECKS_AN_HOUR = 30;
export const checkKey = (userId: string): string => `domain-check:${userId}`;
export const SLOW_DOWN = refuse("slow_down", "Too many checks this hour. Try again later.");

export const NEW_DOMAIN = z.object({ name: z.string().trim().min(4).max(253) });

export const domainRoutes = new Hono<PanelEnv>()
	.get("/domains", async (c) => {
		const rows = await domainsOf(c.env.DB, c.get("user").id);
		return c.json({
			rows,
			shared: sharedDomains(c.env),
			providers: providersOn(c.env),
			carriers: [...CARRIERS],
			provisioning: provisioningOn(c.env),
			limits: { domains: DOMAINS_MAX, sharedInboxes: SHARED_INBOXES_MAX, sharedRecipientsADay: SHARED_RECIPIENTS_A_DAY },
		} satisfies Domains);
	})
	.post("/domains", body(NEW_DOMAIN), async (c) => {
		const sent = c.req.valid("json");
		const user = c.get("user");
		const added = await addDomain(c.env, user.id, sent.name, nowSeconds());
		if ("error" in added) return c.json(refuse(added.error, added.said), 422);
		const view = await domainView(c.env, user.id, added.id, true);
		return view ? c.json(view) : c.json(NOT_FOUND, 404);
	})
	.get("/domains/:id", async (c) => {
		const view = await domainView(c.env, c.get("user").id, c.req.param("id"), true);
		return view ? c.json(view) : c.json(NOT_FOUND, 404);
	})
	.post("/domains/:id/verify", async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, checkKey(user.id), CHECKS_AN_HOUR, now))) return c.json(SLOW_DOWN, 429);
		const checked = await checkDomain(c.env, user.id, c.req.param("id"), now);
		return checked ? c.json(checked) : c.json(NOT_FOUND, 404);
	})
	.delete("/domains/:id", async (c) => {
		const user = c.get("user");
		const row = await ownedDomain(c.env.DB, user.id, c.req.param("id"));
		if (!row || !(await removeDomain(c.env.DB, user.id, row.id))) return c.json(NOT_FOUND, 404);
		await releaseProvider(c.env, row);
		await sweepAgents(c.env.DB, user.id, nowSeconds());
		return c.body(null, 204);
	});
