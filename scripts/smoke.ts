// After a deploy: the live service at its address answers its public files, its OAuth metadata, and an MCP call without a
// token with a sign-in challenge. `bun scripts/smoke.ts https://mail.example`; a failing check is retried a few times, then
// named, and the run fails.
import { isSiteAddress } from "../src/core/setup.ts";

export type Check = { path: string; method?: "POST"; status: number; type?: string; holds?: (site: string) => string; header?: (site: string) => [string, string] };

export const CHECKS: readonly Check[] = [
	{ path: "/", status: 200, type: "text/html", holds: (site) => `${site}/mcp` },
	{ path: "/docs", status: 200, type: "text/html" },
	{ path: "/security", status: 200, type: "text/html" },
	{ path: "/privacy", status: 200, type: "text/html" },
	{ path: "/terms", status: 200, type: "text/html" },
	{ path: "/robots.txt", status: 200, type: "text/plain", holds: (site) => `Sitemap: ${site}/sitemap.xml` },
	{ path: "/sitemap.xml", status: 200, type: "xml", holds: (site) => `<loc>${site}/docs</loc>` },
	{ path: "/llms.txt", status: 200, type: "text/plain", holds: (site) => `${site}/mcp` },
	{ path: "/.well-known/security.txt", status: 200, type: "text/plain", holds: () => "Contact: mailto:" },
	{ path: "/.well-known/oauth-protected-resource", status: 200, type: "application/json", holds: (site) => `"resource":"${site}/mcp"` },
	{
		path: "/mcp",
		method: "POST",
		status: 401,
		header: (site) => ["www-authenticate", `resource_metadata="${site}/.well-known/oauth-protected-resource/mcp"`],
	},
];

const MCP_PING = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
const TRIES = 5;
const WAIT_MS = 3000;

/** What is wrong with an answer, or null when it is what the check asks for. */
export async function wrongWith(check: Check, site: string, answer: Response): Promise<string | null> {
	if (answer.status !== check.status) return `answered ${answer.status}, not ${check.status}`;
	const type = answer.headers.get("content-type") ?? "";
	if (check.type && !type.includes(check.type)) return `came as ${type || "no type"}, not ${check.type}`;
	if (check.header) {
		const [name, part] = check.header(site);
		if (!(answer.headers.get(name) ?? "").includes(part)) return `has no ${name} with ${part}`;
	}
	if (check.holds && !(await answer.text()).includes(check.holds(site))) return `does not hold ${check.holds(site)}`;
	return null;
}

const ask = (site: string, check: Check, fetcher: typeof fetch): Promise<Response> =>
	fetcher(`${site}${check.path}`, {
		method: check.method ?? "GET",
		redirect: "manual",
		headers: { "user-agent": "mailvalet-smoke", ...(check.method ? { "content-type": "application/json", accept: "application/json, text/event-stream" } : {}) },
		...(check.method ? { body: MCP_PING } : {}),
	});

/** Each check that still fails after its tries, with what was wrong. */
export async function smoke(site: string, fetcher: typeof fetch = fetch, tries = TRIES, waitMs = WAIT_MS): Promise<string[]> {
	const failed: string[] = [];
	for (const check of CHECKS) {
		let wrong: string | null = null;
		for (let tried = 1; tried <= tries; tried++) {
			wrong = await ask(site, check, fetcher).then((answer) => wrongWith(check, site, answer), (error: unknown) => `could not be reached: ${String(error)}`);
			if (!wrong) break;
			if (tried < tries) await Bun.sleep(waitMs);
		}
		if (wrong) failed.push(`${check.method ?? "GET"} ${check.path} ${wrong}`);
	}
	return failed;
}

if (import.meta.main) {
	const site = (Bun.argv[2] ?? "").trim();
	if (!isSiteAddress(site)) {
		console.error("Usage: bun scripts/smoke.ts https://mail.example (the address with nothing after the host)");
		process.exit(1);
	}
	const failed = await smoke(site);
	for (const line of failed) console.error(`::error title=Smoke check::${line}`);
	if (failed.length > 0) process.exit(1);
	console.log(`${CHECKS.length} checks passed at ${site}.`);
}
