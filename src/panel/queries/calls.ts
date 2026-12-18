// Calls from the record, with the names the person knows the agent and the mailbox by.
import type { ActivityRow } from "../../mcp/activity.ts";
import { namesFor } from "./names.ts";
import type { ActivityView } from "../types.ts";

/** What a call's agent is named once the agent was removed. */
export const REMOVED_AGENT = "A removed agent";

export async function callsOf(db: D1Database, userId: string, rows: ActivityRow[]): Promise<ActivityView[]> {
	const names = await namesFor(
		db,
		userId,
		rows.flatMap((row) => (row.detail?.agent ? [row.clientId, row.detail.agent] : [row.clientId])),
		rows.map((row) => row.mailboxId),
	);
	const nameOf = (clientId: string): string => names.agents.get(clientId) ?? REMOVED_AGENT;
	return rows.map((row) => ({ ...row, agent: nameOf(row.clientId), mailbox: (row.mailboxId && names.mailboxes.get(row.mailboxId)) || null, ...(row.detail?.agent ? { about: nameOf(row.detail.agent) } : {}) }));
}
