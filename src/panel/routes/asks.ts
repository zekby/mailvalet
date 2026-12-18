// /api/panel/asks: the sends that wait for the person's yes, each with its draft as the mail server holds it, and their answers.
import { Hono } from "hono";
import * as z from "zod";
import { isPaused } from "../../auth/account.ts";
import { draftsBy } from "../../asks/drafts.ts";
import { PAUSED_YES, runAsk } from "../../asks/run.ts";
import { decide, settleAsks } from "../../asks/store.ts";
import { nowSeconds } from "../../core/env.ts";
import { later } from "../../core/later.ts";
import { followAsk } from "../../telegram/follow.ts";
import { ASKS_ONLY, asksPage, asksPageSize } from "../queries/asks.ts";
import { body, oneOf, PAGE, type PanelEnv, query, refuse, WORD } from "./http.ts";
import { namesFor } from "../queries/names.ts";
import type { Answered, AsksPage, AskView } from "../types.ts";

export const ANSWER = z.object({ yes: z.boolean() });
/** The waiting sends without `only`. `agent` (a clientId) and `mailbox` (an id) narrow the list. */
export const ASKS_QUERY = z.object({ only: oneOf(ASKS_ONLY), agent: WORD, mailbox: WORD, page: PAGE });

export const askRoutes = new Hono<PanelEnv>()
	.get("/asks", query(ASKS_QUERY), async (c) => {
		const user = c.get("user");
		const asked = c.req.valid("query");
		await settleAsks(c.env.DB, user.id, nowSeconds());
		const ask = { only: asked.only ?? "waiting", clientId: asked.agent ?? null, mailboxId: asked.mailbox ?? null, page: asked.page };
		const found = await asksPage(c.env.DB, user.id, ask);
		const [names, drafts] = await Promise.all([
			namesFor(
				c.env.DB,
				user.id,
				found.rows.map((row) => row.clientId),
				found.rows.map((row) => row.mailboxId),
			),
			draftsBy(
				c.env,
				user.id,
				found.rows.filter((row) => row.state === "waiting"),
			),
		]);
		const rows: AskView[] = found.rows.map(({ userId: _, emailId, ...row }) => ({
			...row,
			agent: names.agents.get(row.clientId) ?? "An agent",
			mailbox: names.mailboxes.get(row.mailboxId) ?? "",
			server: names.servers.get(row.mailboxId) ?? null,
			mail: drafts.get(row.mailboxId)?.get(emailId) ?? null,
		}));
		return c.json({ rows, total: found.total, counts: found.counts, page: found.page, size: asksPageSize(ask.only) } satisfies AsksPage);
	})
	.post("/asks/:id", body(ANSWER), async (c) => {
		const sent = c.req.valid("json");
		const now = nowSeconds();
		// A yes while agents are paused sends nothing and the send keeps waiting; a no is always taken.
		if (sent.yes && (await isPaused(c.env.DB, c.get("user").id))) return c.json(refuse("paused", PAUSED_YES), 409);
		const ask = await decide(c.env.DB, c.get("user").id, c.req.param("id"), sent.yes, now);
		if (!ask) return c.json(refuse("not_waiting", "This send no longer waits for an answer."), 409);
		const answered: Answered = sent.yes ? await runAsk(c.env, ask, now) : { state: "declined", reason: null };
		// The chat message that told this send, if any, now says how it ended.
		await later(followAsk(c.env, ask.id, nowSeconds()));
		return c.json(answered);
	});
