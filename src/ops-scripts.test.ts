// scripts/smoke.ts and scripts/metrics.ts: what a post-deploy check counts as wrong, and what the counts query asks.
import { expect, test } from "bun:test";
import { askedOf, linesOf, sqlOf } from "../scripts/metrics.ts";
import { CHECKS, smoke, wrongWith } from "../scripts/smoke.ts";

const SITE = "https://mail.example";

/** A live service that answers every check as it should. */
const healthy = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
	const path = new URL(String(input)).pathname;
	if (path === "/mcp" && init?.method === "POST") return new Response("", { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"` } });
	if (path === "/robots.txt") return new Response(`User-agent: *\nSitemap: ${SITE}/sitemap.xml\n`, { headers: { "content-type": "text/plain" } });
	if (path === "/sitemap.xml") return new Response(`<urlset><url><loc>${SITE}/docs</loc></url></urlset>`, { headers: { "content-type": "application/xml" } });
	if (path === "/llms.txt") return new Response(`${SITE}/mcp`, { headers: { "content-type": "text/plain; charset=utf-8" } });
	if (path === "/.well-known/security.txt") return new Response("Contact: mailto:help@mail.example", { headers: { "content-type": "text/plain" } });
	if (path === "/.well-known/oauth-protected-resource") return Response.json({ resource: `${SITE}/mcp` });
	return new Response(`<code>${SITE}/mcp</code>`, { headers: { "content-type": "text/html; charset=utf-8" } });
};

test("every asked path is checked, and a healthy service passes", async () => {
	expect(CHECKS.map((check) => check.path)).toEqual(["/", "/docs", "/security", "/privacy", "/terms", "/robots.txt", "/sitemap.xml", "/llms.txt", "/.well-known/security.txt", "/.well-known/oauth-protected-resource", "/mcp"]);
	expect(await smoke(SITE, healthy as typeof fetch, 1, 0)).toEqual([]);
});

test("a wrong status, type, header or body is named; a fetch that throws is retried then named", async () => {
	const mcp = CHECKS.find((check) => check.path === "/mcp");
	const robots = CHECKS.find((check) => check.path === "/robots.txt");
	if (!mcp || !robots) throw new Error("checks missing");
	expect(await wrongWith(mcp, SITE, new Response("", { status: 200 }))).toBe("answered 200, not 401");
	expect(await wrongWith(mcp, SITE, new Response("", { status: 401 }))).toContain("has no www-authenticate");
	expect(await wrongWith(robots, SITE, new Response("User-agent: *", { headers: { "content-type": "text/html" } }))).toContain("not text/plain");
	expect(await wrongWith(robots, SITE, new Response("User-agent: *", { headers: { "content-type": "text/plain" } }))).toContain("does not hold Sitemap:");
	const resource = CHECKS.find((check) => check.path === "/.well-known/oauth-protected-resource");
	if (!resource) throw new Error("check missing");
	const metadata = (body: string) => new Response(body, { headers: { "content-type": "application/json" } });
	expect(await wrongWith(resource, SITE, metadata(JSON.stringify({ resource: `${SITE}/mcp` })))).toBeNull();
	expect(await wrongWith(resource, SITE, metadata(JSON.stringify({ resource: `${SITE}/mcp/other`, note: `"resource":"${SITE}/mcp"` })))).toContain("names resource");
	expect(await wrongWith(resource, SITE, metadata(JSON.stringify({ resource: `${SITE}/mcp` }).slice(1)))).toBe("is not JSON");
	let tries = 0;
	const down = (async () => {
		tries += 1;
		throw new Error("refused");
	}) as unknown as typeof fetch;
	const failed = await smoke(SITE, down, 2, 0);
	expect(failed).toHaveLength(CHECKS.length);
	expect(failed[0]).toBe("GET / could not be reached: Error: refused");
	expect(tries).toBe(CHECKS.length * 2);
});

test("every smoke request carries a timeout", async () => {
	const signals: (AbortSignal | null | undefined)[] = [];
	const seen = (async (input: RequestInfo | URL, init?: RequestInit) => {
		signals.push(init?.signal);
		return healthy(input, init);
	}) as typeof fetch;
	expect(await smoke(SITE, seen, 1, 0)).toEqual([]);
	expect(signals).toHaveLength(CHECKS.length);
	for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
});

test("the counts query takes its account and dataset from flags or env, checks them, and never names a value it refuses", () => {
	const env = { CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", METRICS_DATASET: "usage_counts", CLOUDFLARE_API_TOKEN: "token" };
	expect(askedOf([], env)).toEqual({ asked: { account: env.CLOUDFLARE_ACCOUNT_ID, dataset: "usage_counts", days: 30, token: "token" } });
	expect(askedOf(["--dataset", "other_set", "--days", "7"], env)).toMatchObject({ asked: { dataset: "other_set", days: 7 } });
	expect(askedOf(["--dataset", "x; DROP TABLE", "--days", "400"], { CLOUDFLARE_ACCOUNT_ID: "nope" })).toEqual({ wrong: ["account", "dataset", "days", "CLOUDFLARE_API_TOKEN"] });
	expect(askedOf(["--acount", "x"], env)).toEqual({ wrong: ["flags"] });
	expect(askedOf(["--days"], env)).toEqual({ wrong: ["flags"] });
	expect(sqlOf("usage_counts", 7)).toContain("FROM usage_counts WHERE timestamp > NOW() - INTERVAL '7' DAY");
	expect(linesOf([{ event: "tool_called", first: "read_mail", second: "done", n: 12.0 }, { event: "account_created", first: "code", second: "", n: 3 }])).toEqual(["tool_called\tread_mail\tdone\t12", "account_created\tcode\t\t3"]);
});
