// /api/panel/inboxes: the person's agent inboxes (src/gate/): the list, making one, changing one (who may write to it, a pause, the
// mailbox it lands in), and removing one. Browser only: no manager's tool.
import { Hono } from "hono";
import * as z from "zod";
import { nowSeconds } from "../../core/env.ts";
import { inboxSending, sharedDomains } from "../../domains/names.ts";
import { ACCEPT, ACCEPT_DEFAULT } from "../../gate/accept.ts";
import { changeInbox, inboxesOf, landingsOf, removeInbox } from "../../gate/inboxes.ts";
import { INBOXES_MAX, makeInbox } from "../../gate/make.ts";
import { sweepAgents } from "../../grants/store.ts";
import { MailServerError } from "../../mail/server.ts";
import { ADDRESS_MAX } from "../queries/mailboxes.ts";
import type { Inboxes } from "../types.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";

const LANDING = z.string().min(1).max(64);
export const NEW_INBOX = z.object({ address: z.string().trim().min(3).max(ADDRESS_MAX), landing: LANDING, accept: ACCEPT.optional() });
export const CHANGE_INBOX = z
	.object({ accept: ACCEPT.optional(), paused: z.boolean().optional(), landing: LANDING.optional() })
	.refine((change) => change.accept !== undefined || change.paused !== undefined || change.landing !== undefined);

/** The domains the person may make an inbox on now: the shared ones, then their own proven ones. */
async function domainsFor(env: PanelEnv["Bindings"], userId: string): Promise<string[]> {
	const shared = sharedDomains(env);
	const { results } = await env.DB.prepare("SELECT name FROM inbox_domain WHERE user_id = ?1 AND ownership = 'verified' ORDER BY name").bind(userId).all<{ name: string }>();
	return [...shared, ...results.map((row) => row.name).filter((name) => !shared.includes(name))];
}

export const inboxRoutes = new Hono<PanelEnv>()
	.get("/inboxes", async (c) => {
		const user = c.get("user");
		const [rows, landings, domains] = await Promise.all([inboxesOf(c.env, user.id, nowSeconds()), landingsOf(c.env.DB, user.id), domainsFor(c.env, user.id)]);
		return c.json({ rows, domains, landings, max: INBOXES_MAX, sends: inboxSending(c.env) } satisfies Inboxes);
	})
	.post("/inboxes", body(NEW_INBOX), async (c) => {
		const sent = c.req.valid("json");
		const made = await makeInbox(c.env, c.get("user"), sent.address, sent.landing, sent.accept ?? ACCEPT_DEFAULT, nowSeconds());
		if ("error" in made) return made.error === "landing_failed" ? c.json(refuse(made.error, made.said), 502) : c.json(refuse(made.error, made.said), 422);
		return c.json({ id: made.id });
	})
	.patch("/inboxes/:id", body(CHANGE_INBOX), async (c) => {
		const changed = await changeInbox(c.env, c.get("user").id, c.req.param("id"), c.req.valid("json"), nowSeconds());
		if (changed instanceof MailServerError) return c.json(refuse("landing_failed", `The new landing mailbox did not make the inbox's folder. ${changed.whole}`), 502);
		if (changed === "not_found") return c.json(NOT_FOUND, 404);
		if (changed === "no_landing") return c.json(refuse("no_landing", "Pick one of your connected mailboxes that is connected now."), 422);
		return c.body(null, 204);
	})
	.delete("/inboxes/:id", async (c) => {
		const user = c.get("user");
		if (!(await removeInbox(c.env.DB, user.id, c.req.param("id")))) return c.json(NOT_FOUND, 404);
		await sweepAgents(c.env.DB, user.id, nowSeconds());
		return c.body(null, 204);
	});
