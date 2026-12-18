// The activity record as a file the person keeps: CSV (papaparse, formulas escaped) or JSON Lines. A row holds ids, the names the
// person knows the agent and the mailbox by, the tool, how the call ended, when and how long, and the shield counts by kind. No
// mail id, no note and nothing of a mail.
import { unparse } from "papaparse";
import type { Shield } from "../../core/shield.ts";
import type { ActivityView } from "../types.ts";

export const EXPORT_FORMATS = ["csv", "jsonl"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
/** Rows in one file, the newest first. */
export const EXPORT_ROWS_MAX = 10_000;

export type ExportRow = { id: number; at: string; agent_id: string; agent: string; mailbox_id: string | null; mailbox: string | null; tool: string; outcome: string; ms: number | null; shield: Shield };

const COLUMNS = ["id", "at", "agent_id", "agent", "mailbox_id", "mailbox", "tool", "outcome", "ms", "shield"] as const satisfies readonly (keyof ExportRow)[];

export const rowOf = (view: ActivityView): ExportRow => ({
	id: view.id,
	at: new Date(view.at * 1000).toISOString(),
	agent_id: view.clientId,
	agent: view.agent,
	mailbox_id: view.mailboxId,
	mailbox: view.mailbox,
	tool: view.tool,
	outcome: view.outcome,
	ms: view.ms,
	shield: view.detail?.shield ?? {},
});

/** Shield counts in one cell: `kind:n` apart by spaces. */
const shieldCell = (shield: Shield): string =>
	Object.entries(shield)
		.map(([kind, n]) => `${kind}:${n}`)
		.join(" ");

const cellOf = (row: ExportRow, column: (typeof COLUMNS)[number]): string | number => (column === "shield" ? shieldCell(row.shield) : (row[column] ?? ""));

export type ExportFile = { body: string; type: string; name: string };

export function fileOf(rows: readonly ExportRow[], format: ExportFormat): ExportFile {
	const name = `mailvalet-activity.${format}`;
	if (format === "jsonl") return { body: rows.map((row) => `${JSON.stringify(row)}\n`).join(""), type: "application/x-ndjson; charset=utf-8", name };
	const data = rows.map((row) => COLUMNS.map((column) => cellOf(row, column)));
	return { body: unparse({ fields: [...COLUMNS], data }, { escapeFormulae: true }), type: "text/csv; charset=utf-8", name };
}
