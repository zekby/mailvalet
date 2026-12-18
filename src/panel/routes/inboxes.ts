// /api/panel/inboxes: the person's agent inboxes (src/gate/): the list, making one, who may write to one, and removing one.
import { Hono } from "hono";
import * as z from "zod";
import { nowSeconds } from "../../core/env.ts";
import { ACCEPT, ACCEPT_DEFAULT } from "../../gate/accept.ts";
import { domainsOf } from "../../gate/domains.ts";
import { changeAccept, INBOXES_MAX, inboxesOf, landingsOf, makeInbox, removeInbox } from "../../gate/inboxes.ts";
import { sweepAgents } from "../../grants/store.ts";
import { ADDRESS_MAX } from "../queries/mailboxes.ts";
import type { Inboxes } from "../types.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";

export const NEW_INBOX = z.object({ address: z.string().trim().min(3).max(ADDRESS_MAX), landing: z.string().min(1).max(64), accept: ACCEPT.optional() });
export const CHANGE_INBOX = z.object({ accept: ACCEPT });

export const inboxRoutes = new Hono<PanelEnv>()
	.get("/inboxes", async (c) => {
		const user = c.get("user");
		const [rows, landings] = await Promise.all([inboxesOf(c.env.DB, user.id, nowSeconds()), landingsOf(c.env.DB, user.id)]);
		return c.json({ rows, domains: domainsOf(c.env, user.email), landings, max: INBOXES_MAX, sends: c.env.MAIL_OUT !== undefined } satisfies Inboxes);
	})
	.post("/inboxes", body(NEW_INBOX), async (c) => {
		const sent = c.req.valid("json");
		const made = await makeInbox(c.env, c.get("user"), sent.address, sent.landing, sent.accept ?? ACCEPT_DEFAULT, nowSeconds());
		if ("error" in made) return made.error === "landing_failed" ? c.json(refuse(made.error, made.said), 502) : c.json(refuse(made.error, made.said), 422);
		return c.json({ id: made.id });
	})
	.patch("/inboxes/:id", body(CHANGE_INBOX), async (c) => {
		if (!(await changeAccept(c.env.DB, c.get("user").id, c.req.param("id"), c.req.valid("json").accept))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	})
	.delete("/inboxes/:id", async (c) => {
		const user = c.get("user");
		if (!(await removeInbox(c.env.DB, user.id, c.req.param("id")))) return c.json(NOT_FOUND, 404);
		await sweepAgents(c.env.DB, user.id, nowSeconds());
		return c.body(null, 204);
	});
