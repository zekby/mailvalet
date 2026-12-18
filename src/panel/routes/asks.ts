// /api/panel/asks: the sends that wait for the person's yes, each with its draft as the mail server holds it, and their answers.
import { Hono } from "hono";
import * as z from "zod";
import { isPaused } from "../../auth/account.ts";
import { PAUSED_YES, runAsk } from "../../asks/run.ts";
import { type Ask, decide, settleAsks } from "../../asks/store.ts";
import { type Env, nowSeconds } from "../../core/env.ts";
import { addressesOf } from "../../mail/model.ts";
import { MailServerError } from "../../mail/server.ts";
import { type Mailbox, mailboxOf, markMailbox, withServer } from "../../mailboxes/store.ts";
import { bodyOf } from "../../tools/read.ts";
import { ASKS_ONLY, asksPage, asksPageSize } from "../queries/asks.ts";
import { body, oneOf, PAGE, type PanelEnv, query, refuse, WORD } from "./http.ts";
import { namesFor } from "../queries/names.ts";
import type { Answered, AsksPage, AskView } from "../types.ts";

/** A waiting send's text is shown in full up to this; past it `cut` tells the person they did not see all of it. */
const DRAFT_CHARS = 200_000;

export const ANSWER = z.object({ yes: z.boolean() });
/** The waiting sends without `only`. `agent` (a clientId) and `mailbox` (an id) narrow the list. */
export const ASKS_QUERY = z.object({ only: oneOf(ASKS_ONLY), agent: WORD, mailbox: WORD, page: PAGE });

type Drafts = Map<string, AskView["mail"]>;

/** The drafts of the waiting asks of one mailbox, read from the mail server in one request; none when it does not answer. */
async function draftsOf(env: Env, box: Mailbox, asks: Ask[]): Promise<Drafts> {
	const drafts: Drafts = new Map();
	if (box.error || asks.length === 0) return drafts;
	try {
		for (const mail of await withServer(env, box, (server) => server.fulls(asks.map((ask) => ask.emailId), false))) {
			const text = bodyOf(mail);
			drafts.set(mail.id, {
				from: mail.from?.[0]?.email ?? "",
				to: addressesOf(mail.to),
				cc: addressesOf(mail.cc),
				bcc: addressesOf(mail.bcc),
				subject: mail.subject ?? "",
				text: text.slice(0, DRAFT_CHARS),
				cut: text.length > DRAFT_CHARS,
				files: mail.attachments.map((file, index) => file.name ?? `file ${index + 1}`),
			});
		}
	} catch (error) {
		if (!(error instanceof MailServerError)) throw error;
		if (error.fault === "refused") await markMailbox(env.DB, box);
	}
	return drafts;
}

/** The drafts of the page's waiting asks, by mailbox id: one request to each mail server. */
async function draftsBy(env: Env, userId: string, waiting: Ask[]): Promise<Map<string, Drafts>> {
	const mailboxIds = [...new Set(waiting.map((ask) => ask.mailboxId))];
	const read = await Promise.all(
		mailboxIds.map(async (id) => {
			const box = await mailboxOf(env.DB, userId, id);
			const drafts: Drafts = box ? await draftsOf(env, box, waiting.filter((ask) => ask.mailboxId === id)) : new Map();
			return [id, drafts] as const;
		}),
	);
	return new Map(read);
}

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
		return c.json(answered);
	});
