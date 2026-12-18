// /api/panel/managers: the AI apps that may work on this panel over MCP (src/manage/). Only a signed-in browser reaches this
// file, so only the person makes a manager or its key; no tool of a manager does.
import { Hono } from "hono";
import * as z from "zod";
import { NAME_MAX } from "../../auth/agent-keys.ts";
import { recent } from "../../auth/session.ts";
import { nowSeconds } from "../../core/env.ts";
import { createManager, MANAGERS_MAX, MAYS, managersOf, removeManager } from "../../manage/keys.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";
import type { Managers, NewManager } from "../types.ts";

export const NEW_MANAGER = z.object({ name: z.string().trim().min(1).max(NAME_MAX), may: z.enum(MAYS), agentKeys: z.boolean().default(false), expiresAt: z.number().int().positive().nullable() });

export const managerRoutes = new Hono<PanelEnv>()
	.get("/managers", async (c) => {
		const rows = await managersOf(c.env.DB, c.get("user").id);
		return c.json({ rows, max: MANAGERS_MAX, mcpUrl: `${c.env.PUBLIC_URL}/mcp/manage` } satisfies Managers);
	})
	.post("/managers", recent, body(NEW_MANAGER), async (c) => {
		const sent = c.req.valid("json");
		const now = nowSeconds();
		if (sent.expiresAt !== null && sent.expiresAt <= now) return c.json(refuse("bad_input", "The end time is in the past."), 400);
		const made = await createManager(c.env.DB, c.get("user").id, sent, now);
		if (!made) return c.json(refuse("too_many", `One person can make ${MANAGERS_MAX} managers.`), 409);
		return c.json(made satisfies NewManager);
	})
	.delete("/managers/:id", async (c) => {
		if (!(await removeManager(c.env.DB, c.get("user").id, c.req.param("id")))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	});
