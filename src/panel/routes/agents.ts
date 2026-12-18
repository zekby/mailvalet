// /api/panel/agents: the list, one agent's page, its keys, and what it may do in each mailbox.
import { Hono } from "hono";
import * as z from "zod";
import { activityOf } from "../../mcp/activity.ts";
import { agentKindOf, createKeyAgent, KEY_AGENTS_MAX, NAME_MAX, renameKeyAgent, renewKey } from "../../auth/agent-keys.ts";
import { isRecent, recent, SIGN_IN_AGAIN } from "../../auth/session.ts";
import { nowSeconds } from "../../core/env.ts";
import { count } from "../../core/metrics.ts";
import { hooksOfAgent, revokeHook } from "../../events/hooks.ts";
import { LEVELS, RULES } from "../../grants/rules.ts";
import { changeGrant, removeAgent } from "../../grants/store.ts";
import { mailboxOf } from "../../mailboxes/store.ts";
import { agentNamed, agentSeen, GRANTS_PAGE, grantOf, grantsPage } from "../queries/agent.ts";
import { AGENTS_ONLY, AGENTS_PAGE, AGENTS_SORT, agentsPage } from "../queries/agents.ts";
import { callsOf } from "../queries/calls.ts";
import { body, NOT_FOUND, oneOf, PAGE, type PanelEnv, query, refuse, search, WORD, ZONE } from "./http.ts";
import { ADDRESS_MAX, viewOf } from "../queries/mailboxes.ts";
import { agentNames } from "../queries/names.ts";
import type { AgentHooks, AgentPage, AgentsPage, GrantPage, GrantsPage, Named, NewAgent } from "../types.ts";

/** The newest calls an agent's page shows. */
const LATEST = 5;

export const NEW_AGENT = z.object({ name: z.string().trim().min(1).max(NAME_MAX) });
export const GRANT = z.object({ level: z.enum(LEVELS), rules: RULES, expiresAt: z.number().int().positive().nullable() });
/** `q` searches names; `page` counts from 1. A page past the end of any list answers its last page. */
export const AGENTS_QUERY = z.object({ q: search(NAME_MAX), only: oneOf(AGENTS_ONLY), sort: oneOf(AGENTS_SORT), page: PAGE, zone: ZONE });
/** `q` searches addresses. */
export const GRANTS_QUERY = z.object({ q: search(ADDRESS_MAX), page: PAGE });

export const agentRoutes = new Hono<PanelEnv>()
	.get("/agents", query(AGENTS_QUERY), async (c) => {
		const asked = c.req.valid("query");
		const found = await agentsPage(c.env.DB, c.get("user").id, { ...asked, only: asked.only ?? null, sort: asked.sort ?? "busiest" }, nowSeconds(), asked.zone);
		return c.json({ ...found, size: AGENTS_PAGE } satisfies AgentsPage);
	})
	.get("/names/agents", query(z.object({ q: search(NAME_MAX), id: WORD })), async (c) => {
		const asked = c.req.valid("query");
		const found = await agentNames(c.env.DB, c.get("user").id, asked.q, asked.id ?? null);
		return c.json(found satisfies Named[]);
	})
	.post("/agents", recent, body(NEW_AGENT), async (c) => {
		const sent = c.req.valid("json");
		const made = await createKeyAgent(c.env.DB, c.get("user").id, sent.name, nowSeconds());
		if (!made) return c.json(refuse("too_many", `One person can make ${KEY_AGENTS_MAX} key agents.`), 409);
		return c.json(made satisfies NewAgent);
	})
	.get("/agents/:clientId", query(z.object({ zone: ZONE })), async (c) => {
		const user = c.get("user");
		const clientId = c.req.param("clientId");
		const [agent, latest] = await Promise.all([agentSeen(c.env.DB, user.id, clientId, nowSeconds(), c.req.valid("query").zone), activityOf(c.env.DB, user.id, null, { clientId }, LATEST)]);
		if (!agent) return c.json(NOT_FOUND, 404);
		return c.json({ ...agent, latest: await callsOf(c.env.DB, user.id, latest) } satisfies AgentPage);
	})
	.patch("/agents/:clientId", body(NEW_AGENT), async (c) => {
		const sent = c.req.valid("json");
		if (!(await renameKeyAgent(c.env.DB, c.get("user").id, c.req.param("clientId"), sent.name, nowSeconds()))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	})
	.post("/agents/:clientId/key", recent, async (c) => {
		const made = await renewKey(c.env.DB, c.get("user").id, c.req.param("clientId"));
		if (!made) return c.json(NOT_FOUND, 404);
		return c.json(made satisfies NewAgent);
	})
	.delete("/agents/:clientId", async (c) => {
		await removeAgent(c.env.DB, c.get("user").id, c.req.param("clientId"));
		return c.body(null, 204);
	})
	.get("/agents/:clientId/webhooks", async (c) => {
		const rows = await hooksOfAgent(c.env, c.get("user").id, c.req.param("clientId"), Date.now());
		return c.json({ rows } satisfies AgentHooks);
	})
	.delete("/agents/:clientId/webhooks/:id", async (c) => {
		if (!(await revokeHook(c.env.DB, c.get("user").id, c.req.param("clientId"), c.req.param("id")))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	})
	.get("/agents/:clientId/grants", query(GRANTS_QUERY), async (c) => {
		const asked = c.req.valid("query");
		const user = c.get("user");
		const found = await grantsPage(c.env.DB, user.id, c.req.param("clientId"), asked.q, asked.page, nowSeconds(), c.env);
		return c.json({ ...found, size: GRANTS_PAGE } satisfies GrantsPage);
	})
	.get("/agents/:clientId/grants/:mailboxId", async (c) => {
		const user = c.get("user");
		const now = nowSeconds();
		const [agent, mailbox, grant] = await Promise.all([
			agentNamed(c.env.DB, user.id, c.req.param("clientId"), now),
			mailboxOf(c.env.DB, user.id, c.req.param("mailboxId")),
			grantOf(c.env.DB, user.id, c.req.param("clientId"), c.req.param("mailboxId"), now),
		]);
		if (!agent || !mailbox) return c.json(NOT_FOUND, 404);
		return c.json({ agent, mailbox: viewOf(mailbox), grant } satisfies GrantPage);
	})
	.put("/agents/:clientId/grants/:mailboxId", body(GRANT), async (c) => {
		const sent = c.req.valid("json");
		const user = c.get("user");
		const now = nowSeconds();
		if (sent.expiresAt !== null && sent.expiresAt <= now) return c.json(refuse("bad_input", "The end time is in the past."), 400);
		if (!(await mailboxOf(c.env.DB, user.id, c.req.param("mailboxId")))) return c.json(NOT_FOUND, 404);
		// Editing an existing full grant can widen its recipients or extend its lifetime.
		if (sent.level === "full" && !isRecent(user, now)) return c.json(SIGN_IN_AGAIN, 403);
		if (!(await changeGrant(c.env.DB, user.id, c.req.param("clientId"), c.req.param("mailboxId"), sent, now))) return c.json(NOT_FOUND, 404);
		count(c.env, { event: "grant_set", level: sent.level, agent: agentKindOf(c.req.param("clientId")) });
		return c.body(null, 204);
	})
	.delete("/agents/:clientId/grants/:mailboxId", async (c) => {
		if (!(await changeGrant(c.env.DB, c.get("user").id, c.req.param("clientId"), c.req.param("mailboxId"), null, nowSeconds()))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	});
