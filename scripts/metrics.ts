// Prints the anonymous usage counts (src/core/metrics.ts) of the last days, summed by event and fields, for the operator.
//   bun scripts/metrics.ts --account <id> --dataset <name> [--days 30]
// The account and dataset come from the flags or from CLOUDFLARE_ACCOUNT_ID and METRICS_DATASET; the token only from
// CLOUDFLARE_API_TOKEN (Account Analytics: Read). Nothing of the hosted service is written in this file.
import { parseArgs } from "node:util";
import { METRICS_DATASET } from "./hosted.ts";

const ACCOUNT = /^[0-9a-f]{32}$/;
const DAYS_DEFAULT = 30;
const DAYS_MAX = 90;
const TIMEOUT_MS = 30_000;
const OPTIONS = { account: { type: "string" }, dataset: { type: "string" }, days: { type: "string" } } as const;

export type Asked = { account: string; dataset: string; days: number; token: string };

/** What to ask for, or what is missing or malformed, by name. A value is never in what this answers. */
export function askedOf(args: string[], env: Record<string, string | undefined>): { asked: Asked } | { wrong: string[] } {
	let values: { account?: string; dataset?: string; days?: string };
	try {
		values = parseArgs({ args, options: OPTIONS, strict: true }).values;
	} catch {
		return { wrong: ["flags"] };
	}
	const account = (values.account ?? env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
	const dataset = (values.dataset ?? env.METRICS_DATASET ?? "").trim();
	const token = (env.CLOUDFLARE_API_TOKEN ?? "").trim();
	const days = Number(values.days ?? DAYS_DEFAULT);
	const wrong = [
		...(ACCOUNT.test(account) ? [] : ["account"]),
		...(METRICS_DATASET.test(dataset) ? [] : ["dataset"]),
		...(Number.isInteger(days) && days >= 1 && days <= DAYS_MAX ? [] : ["days"]),
		...(token ? [] : ["CLOUDFLARE_API_TOKEN"]),
	];
	return wrong.length > 0 ? { wrong } : { asked: { account, dataset, days, token } };
}

/** The SQL: the dataset and days were checked against fixed patterns first, so both stand in it as they are. */
export const sqlOf = (dataset: string, days: number): string =>
	`SELECT blob1 AS event, blob2 AS first, blob3 AS second, SUM(_sample_interval * double1) AS n FROM ${dataset} WHERE timestamp > NOW() - INTERVAL '${days}' DAY GROUP BY event, first, second ORDER BY event, n DESC FORMAT JSON`;

type Row = { event: string; first: string; second: string; n: number };

/** One line a row: event, its two fields, and the count, always in four columns; an empty field stays an empty column. */
export const linesOf = (rows: Row[]): string[] => rows.map((row) => [row.event, row.first, row.second, String(Math.round(Number(row.n)))].join("\t"));

if (import.meta.main) {
	const read = askedOf(Bun.argv.slice(2), process.env);
	if ("wrong" in read) {
		console.error(`Missing or malformed: ${read.wrong.join(", ")}. Usage: bun scripts/metrics.ts --account <id> --dataset <name> [--days 1-${DAYS_MAX}], with CLOUDFLARE_API_TOKEN set.`);
		process.exit(1);
	}
	const { account, dataset, days, token } = read.asked;
	const answer = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
		method: "POST",
		headers: { authorization: `Bearer ${token}` },
		body: sqlOf(dataset, days),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (!answer.ok) {
		console.error(`Cloudflare answered ${answer.status}: ${(await answer.text()).slice(0, 500)}`);
		process.exit(1);
	}
	const { data } = (await answer.json()) as { data: Row[] };
	console.log(linesOf(data).join("\n") || "No counts in these days.");
}
