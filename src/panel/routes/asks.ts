// /api/panel/asks: the sends that wait for the person's yes, each with its draft as the mail server holds it, and their answers.
import { Hono } from "hono";
import * as z from "zod";
import { isPaused } from "../../auth/account.ts";
import { draftsBy } from "../../asks/drafts.ts";
import { editDraft } from "../../asks/edit.ts";
import { SUBJECT_MAX, TEXT_MAX } from "../../asks/limits.ts";
import { PAUSED_YES, runAsk } from "../../asks/run.ts";
import { decide, settleAsks } from "../../asks/store.ts";
import { nowSeconds } from "../../core/env.ts";
import { later } from "../../core/later.ts";
import { followAsk, hideChanged } from "../../telegram/follow.ts";
import { ASKS_ONLY, asksPage, asksPageSize } from "../queries/asks.ts";
import { body, oneOf, PAGE, type PanelEnv, query, refuse, WORD } from "./http.ts";
import { namesFor } from "../queries/names.ts";
import type { Answered, AsksPage, AskView, DraftEdited } from "../types.ts";

export const ANSWER = z.discriminatedUnion("yes", [
	z.object({ yes: z.literal(true), revision: z.number().int().nonnegative() }),
	z.object({ yes: z.literal(false) }),
]);
/** A waiting send's new subject and text, and the `revision` of the view they were written in. */
export const DRAFT_EDIT = z.object({ revision: z.number().int().nonnegative(), subject: z.string().trim().min(1).max(SUBJECT_MAX), text: z.string().max(TEXT_MAX) });
/** Why an edit was refused: 404 for what is gone, 409 for a send that moved on, 422 for a draft that cannot be written here. */
const EDIT_STATUS = { not_found: 404, not_waiting: 409, stale: 409, busy: 409, no_draft: 422, cut: 422, too_large: 422, refused: 502, unreachable: 502, method: 502 } as const;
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
	.patch("/asks/:id/draft", body(DRAFT_EDIT), async (c) => {
		const id = c.req.param("id");
		const done = await editDraft(c.env, c.get("user").id, id, c.req.valid("json"), nowSeconds());
		if ("error" in done) return c.json(refuse(done.error, done.said), EDIT_STATUS[done.error]);
		// A draft shown in the chat is put away: the chat shows the new one only when asked again.
		await later(hideChanged(c.env, id, nowSeconds()));
		return c.json(done satisfies DraftEdited);
	})
	.post("/asks/:id", body(ANSWER), async (c) => {
		const sent = c.req.valid("json");
		const userId = c.get("user").id;
		const id = c.req.param("id");
		const now = nowSeconds();
		// A yes while agents are paused sends nothing and the send keeps waiting; a no is always taken.
		if (sent.yes && (await isPaused(c.env.DB, userId))) return c.json(refuse("paused", PAUSED_YES), 409);
		const ask = await decide(c.env.DB, userId, id, sent.yes, now, null, sent.yes ? sent.revision : null);
		if (!ask) {
			if (sent.yes) {
				const still = await c.env.DB.prepare("SELECT revision, edit_until AS editUntil FROM ask WHERE id = ?1 AND user_id = ?2 AND state = 'waiting' AND expires_at > ?3")
					.bind(id, userId, now)
					.first<{ revision: number; editUntil: number | null }>();
				if (still && still.revision !== sent.revision) return c.json(refuse("stale", "The draft changed since you opened it. Read it again before sending."), 409);
				if (still && (still.editUntil ?? 0) > now) return c.json(refuse("busy", "The draft is being changed right now. Try again in a moment."), 409);
			}
			return c.json(refuse("not_waiting", "This send no longer waits for an answer."), 409);
		}
		const answered: Answered = sent.yes ? await runAsk(c.env, ask, now) : { state: "declined", reason: null };
		// The chat message that told this send, if any, now says how it ended.
		await later(followAsk(c.env, ask.id, nowSeconds()));
		return c.json(answered);
	});
