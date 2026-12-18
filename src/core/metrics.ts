// Anonymous counts of how the service is used, written to a Workers Analytics Engine dataset (`METRICS`) when one is bound. Only
// the hosted service binds it (scripts/hosted.ts); a copy without it writes nothing. A count carries only names from the fixed
// lists below: never an account, a mailbox, an agent, an id, an address, an IP address or mail. Nothing is counted in a page.
import type { MiddlewareHandler } from "hono";
import type { Provider } from "../auth/providers.ts";
import type { Level } from "../grants/rules.ts";
import type { MailboxAuth } from "../mailboxes/providers.ts";
import type { Outcome } from "../mcp/activity.ts";
import type { Env } from "./env.ts";

/** Who an agent registered as, by family: a registration's free-text `client_name` is never written as it came. */
export const CLIENT_FAMILIES = [
	["claude-code", /claude[\s_-]*code/],
	["claude", /claude|anthropic/],
	["codex", /codex/],
	["chatgpt", /chatgpt|openai/],
	["cursor", /cursor/],
	["vscode", /visual studio code|vs ?code|copilot/],
	["windsurf", /windsurf|codeium/],
	["gemini", /gemini/],
	["cline", /\bcline\b/],
	["roo-code", /\broo\b|roo[\s_-]*code/],
	["goose", /goose/],
	["zed", /\bzed\b/],
	["raycast", /raycast/],
	["perplexity", /perplexity/],
	["n8n", /n8n/],
	["inspector", /inspector/],
] as const satisfies readonly (readonly [string, RegExp])[];
export type ClientFamily = (typeof CLIENT_FAMILIES)[number][0] | "other";

/** The family a registration's `client_name` belongs to, or `other`. */
export function clientFamily(name: unknown): ClientFamily {
	const said = typeof name === "string" ? name.toLowerCase().slice(0, 200) : "";
	return CLIENT_FAMILIES.find(([, seen]) => seen.test(said))?.[0] ?? "other";
}

/** How a new account signed in: a code by mail, or a provider. */
export type SignUp = "code" | Provider;
/** How an agent signs in: OAuth, or a key the person made. */
export type AgentKind = "oauth" | "key";

/** Every count there is. Each field is a name from a fixed list. */
export type Metric =
	| { event: "client_registered"; family: ClientFamily }
	| { event: "account_created"; via: SignUp }
	| { event: "mailbox_connected"; protocol: "jmap" | "imap"; auth: MailboxAuth }
	| { event: "grant_set"; level: Level; agent: AgentKind }
	| { event: "tool_called"; tool: string; outcome: Outcome };

/** The fields of a metric after its name, in a fixed order: blob2 and blob3 of the data point. */
const fieldsOf = (metric: Metric): [string, string] => {
	switch (metric.event) {
		case "client_registered":
			return [metric.family, ""];
		case "account_created":
			return [metric.via, ""];
		case "mailbox_connected":
			return [metric.protocol, metric.auth];
		case "grant_set":
			return [metric.level, metric.agent];
		case "tool_called":
			return [metric.tool, metric.outcome];
	}
};

/** One data point: the event as index and first blob, its fields after it, and 1 to sum. */
export const pointOf = (metric: Metric): AnalyticsEngineDataPoint => ({ indexes: [metric.event], blobs: [metric.event, ...fieldsOf(metric)], doubles: [1] });

/** Counts one event when this copy binds `METRICS`. Never throws: a count is never worth a failed request. */
export function count(env: Pick<Env, "METRICS">, metric: Metric): void {
	if (!env.METRICS) return;
	try {
		env.METRICS.writeDataPoint(pointOf(metric));
	} catch {
		// The write is fire and forget on Cloudflare's side; a failure here loses one count and nothing else.
	}
}

/**
 * Counts an agent's registration by its family, once it went through. The name is read from the registration's answer (RFC 7591
 * returns the client metadata it kept), so a refused or malformed request is never read.
 */
export const countRegistration: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
	await next();
	if (!c.env.METRICS || !c.res.ok) return;
	const kept = (await c.res
		.clone()
		.json()
		.catch(() => null)) as { client_name?: unknown } | null;
	count(c.env, { event: "client_registered", family: clientFamily(kept?.client_name) });
};
