// /api/panel/activity and /overview: what agents did, call by call and as counts.
import { Hono } from "hono";
import * as z from "zod";
import { ACTIVITY_PAGE, type ActivityFilter, activityOf, OUTCOMES, TOOL_MAX } from "../../mcp/activity.ts";
import { nowSeconds } from "../../core/env.ts";
import { mayTry } from "../../guards/attempts.ts";
import { SHIELD_KINDS } from "../../core/shield.ts";
import { activityCounts } from "../queries/activity.ts";
import { callsOf, REMOVED_AGENT } from "../queries/calls.ts";
import { EXPORT_FORMATS, EXPORT_ROWS_MAX, fileOf, rowOf } from "../queries/export.ts";
import { field, oneOf, type PanelEnv, query, refuse, WORD, ZONE } from "./http.ts";
import { namesFor } from "../queries/names.ts";
import { countedOf, OVERVIEW_DAYS, type OverviewDays } from "../queries/overview.ts";
import type { ActivityCounts, ActivityPage, Overview, Ranked } from "../types.ts";

/** The newest calls the Overview shows. */
const LATEST = 5;
/** Files one person may export an hour: each reads up to EXPORT_ROWS_MAX rows. */
const EXPORTS_AN_HOUR = 10;

/** `?agent=` (a clientId), `?mailbox=` (an id), `?tool=`, `?outcome=` and `?shield=` (a kind the call met) narrow the list. */
export const ACTIVITY_FILTER = z.object({
	agent: WORD,
	mailbox: WORD,
	tool: WORD.transform((tool) => tool?.slice(0, TOOL_MAX) || undefined),
	outcome: oneOf(OUTCOMES),
	shield: oneOf(SHIELD_KINDS),
});
/** `?before=`: the `next` of the page before. */
const BEFORE = field(z.coerce.number<number>().int().positive().nullable(), null);
/** `?format=csv` (without it) or `jsonl`, beside the list's own filter. */
export const EXPORT_QUERY = ACTIVITY_FILTER.extend({ format: field(z.enum(EXPORT_FORMATS), "csv") });
const DAYS = field(z.coerce.number<OverviewDays>().pipe(z.literal(OVERVIEW_DAYS)), 30);

/** The agent, mailbox, tool, outcome and shield kind a query narrows to. */
const chosen = ({ agent, mailbox, tool, outcome, shield }: z.output<typeof ACTIVITY_FILTER>): ActivityFilter => ({ clientId: agent, mailboxId: mailbox, tool, outcome, shield });

export const activityRoutes = new Hono<PanelEnv>()
	.get("/activity", query(ACTIVITY_FILTER.extend({ before: BEFORE })), async (c) => {
		const user = c.get("user");
		const asked = c.req.valid("query");
		const rows = await activityOf(c.env.DB, user.id, asked.before, chosen(asked));
		const page: ActivityPage = { rows: await callsOf(c.env.DB, user.id, rows), next: rows.length === ACTIVITY_PAGE ? (rows.at(-1)?.id ?? null) : null };
		return c.json(page);
	})
	.get("/activity/export", query(EXPORT_QUERY), async (c) => {
		const user = c.get("user");
		const asked = c.req.valid("query");
		if (!(await mayTry(c.env.DB, `export:${user.id}`, EXPORTS_AN_HOUR, nowSeconds()))) return c.json(refuse("slow_down", "Too many exports. Wait an hour and try again."), 429);
		const rows = await callsOf(c.env.DB, user.id, await activityOf(c.env.DB, user.id, null, chosen(asked), EXPORT_ROWS_MAX));
		const file = fileOf(rows.map(rowOf), asked.format);
		return c.body(file.body, 200, { "content-type": file.type, "content-disposition": `attachment; filename="${file.name}"`, "cache-control": "no-store" });
	})
	.get("/activity/counts", query(ACTIVITY_FILTER.extend({ zone: ZONE })), async (c) => {
		const asked = c.req.valid("query");
		const counts = await activityCounts(c.env.DB, c.get("user").id, chosen(asked), asked.zone, nowSeconds());
		return c.json(counts satisfies ActivityCounts);
	})
	.get("/overview", query(z.object({ days: DAYS, zone: ZONE })), async (c) => {
		const user = c.get("user");
		const db = c.env.DB;
		const { days, zone } = c.req.valid("query");
		const [counted, latest] = await Promise.all([countedOf(db, user.id, days, nowSeconds(), zone), activityOf(db, user.id, null, {}, LATEST)]);
		const [names, calls] = await Promise.all([
			namesFor(
				db,
				user.id,
				counted.agents.map((agent) => agent.id),
				counted.mailboxes.map((box) => box.id),
			),
			callsOf(db, user.id, latest),
		]);
		const ranked = (id: string, calls: number, name: string | undefined, gone: string): Ranked => ({ id, calls, name: name ?? gone, here: name !== undefined });
		const overview: Overview = {
			days,
			byDay: counted.byDay,
			ended: counted.ended,
			ms: counted.ms,
			waitingSince: counted.waitingSince,
			shield: counted.shield,
			agents: counted.agents.map(({ id, calls }) => ranked(id, calls, names.agents.get(id), REMOVED_AGENT)),
			mailboxes: counted.mailboxes.map(({ id, calls }) => ranked(id, calls, names.mailboxes.get(id), "A removed mailbox")),
			tools: counted.tools.map(({ id, calls }) => ({ tool: id, calls })),
			latest: calls,
		};
		return c.json(overview);
	});
