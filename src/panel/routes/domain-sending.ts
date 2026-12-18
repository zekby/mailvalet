// /api/panel/domains/:id/sending: how an own domain's inboxes send (src/domains/sending.ts): set a carrier (its login or key tried
// first), go back to this copy's Cloudflare sending, or send one test mail to the person's own address. Browser only.
import { Hono } from "hono";
import { nowSeconds } from "../../core/env.ts";
import { dropSending, SENDING_BODY, setSending, testSending } from "../../domains/sending.ts";
import { domainView } from "../../domains/store.ts";
import { mayTry } from "../../guards/attempts.ts";
import type { DomainSendingSet } from "../types.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";

/** Carrier changes one person may make an hour: each signs in to an SMTP server or asks Resend. */
const SETS_AN_HOUR = 20;
/** Test mails one person may send an hour. */
const TESTS_AN_HOUR = 5;
const slowDown = refuse("slow_down", "Too many tries this hour. Try again later.");

export const domainSendingRoutes = new Hono<PanelEnv>()
	.put("/domains/:id/sending", body(SENDING_BODY), async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, `domain-sending:${user.id}`, SETS_AN_HOUR, now))) return c.json(slowDown, 429);
		const set = await setSending(c.env, user.id, c.req.param("id"), c.req.valid("json"), now);
		if ("error" in set) return set.error === "not_found" ? c.json(NOT_FOUND, 404) : c.json(refuse(set.error, set.said), set.error === "unreachable" || set.error === "provider_down" ? 502 : 422);
		const view = await domainView(c.env, user.id, c.req.param("id"));
		return view ? c.json({ view, ready: set.ready } satisfies DomainSendingSet) : c.json(NOT_FOUND, 404);
	})
	.delete("/domains/:id/sending", async (c) => {
		const user = c.get("user");
		if (!(await dropSending(c.env.DB, user.id, c.req.param("id"), nowSeconds()))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	})
	.post("/domains/:id/sending/test", async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		if (!(await mayTry(c.env.DB, `domain-test:${user.id}`, TESTS_AN_HOUR, now))) return c.json(slowDown, 429);
		const tested = await testSending(c.env, user.id, user.email, c.req.param("id"), now);
		if ("error" in tested) return tested.error === "not_found" ? c.json(NOT_FOUND, 404) : c.json(refuse(tested.error, tested.said), tested.error === "failed" ? 502 : 422);
		return c.json(tested);
	});
