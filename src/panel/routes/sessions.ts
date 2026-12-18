// /api/panel/sessions: the browsers signed in to the person's account, through better-auth's own session API. Each is told by its
// id and times only: the token that is the session never leaves the Worker, and no browser or place is kept (src/auth/auth.ts).
import { Hono } from "hono";
import { authFor } from "../../auth/auth.ts";
import { recent } from "../../auth/session.ts";
import type { Env } from "../../core/env.ts";
import { NOT_FOUND, type PanelEnv, refuse } from "./http.ts";
import type { Sessions } from "../types.ts";

const secondsOf = (date: Date | string): number => Math.floor(new Date(date).getTime() / 1000);

/** The person's live sessions, with their tokens for the Worker's own use, and the id of the one asking. */
async function sessionsOf(headers: Headers, env: Env) {
	const auth = await authFor(env);
	const [all, current] = await Promise.all([auth.api.listSessions({ headers }), auth.api.getSession({ headers })]);
	return { auth, all, currentId: current?.session.id ?? null };
}

export const sessionRoutes = new Hono<PanelEnv>()
	.get("/sessions", async (c) => {
		const { all, currentId } = await sessionsOf(c.req.raw.headers, c.env);
		const rows = all
			.map((one) => ({ id: one.id, createdAt: secondsOf(one.createdAt), updatedAt: secondsOf(one.updatedAt), expiresAt: secondsOf(one.expiresAt), current: one.id === currentId }))
			.sort((a, b) => Number(b.current) - Number(a.current) || b.updatedAt - a.updatedAt);
		return c.json({ rows } satisfies Sessions);
	})
	.delete("/sessions/:id", recent, async (c) => {
		const headers = c.req.raw.headers;
		const { auth, all, currentId } = await sessionsOf(headers, c.env);
		const one = all.find((session) => session.id === c.req.param("id"));
		if (!one) return c.json(NOT_FOUND, 404);
		if (one.id === currentId) return c.json(refuse("current", "This is the browser you are using. Sign out here instead."), 409);
		await auth.api.revokeSession({ headers, body: { token: one.token } });
		return c.body(null, 204);
	})
	.post("/sessions/revoke-others", recent, async (c) => {
		await (await authFor(c.env)).api.revokeOtherSessions({ headers: c.req.raw.headers });
		return c.body(null, 204);
	});
