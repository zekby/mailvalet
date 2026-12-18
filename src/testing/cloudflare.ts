// A stand-in for the part of the Cloudflare API a setup uses (src/domains/cloudflare-*.ts): one account's zones, DNS records,
// Email Routing with its catch-all and rules, and Workers, for one token. Another token is refused as Cloudflare refuses it; a
// permission in `lacking` answers 403. `writes` lists every change; `dohOf` answers the DNS resolver from the zone's records, so a
// check after a setup reads what it wrote.
import { CLOUDFLARE_API } from "../domains/cloudflare-api.ts";
import type { Permission } from "../domains/cloudflare-token.ts";
import { CLOUDFLARE_MX } from "../domains/providers.ts";
import { RECORD, type RecordType } from "../core/dns.ts";

export const CF_TOKEN = "cfToken_0123456789abcdefghijklmnopqrstuv";
export const CF_ACCOUNT = "0123456789abcdef0123456789abcdef";

export type FakeRecord = { id: string; type: string; name: string; content: string; priority?: number; comment?: string | null; proxied?: boolean };
type Rule = { enabled: boolean; actions: { type: string; value: string[] }[] };
export type FakeScript = { metadata: { bindings: { type: string; name: string; text: string }[] }; module: string; workersDev: boolean };

export type CloudflareFake = {
	zones: { id: string; name: string }[];
	records: FakeRecord[];
	routing: Set<string>;
	catchAll: Map<string, Rule>;
	literal: number;
	scripts: Map<string, FakeScript>;
	lacking: Set<Permission>;
	/** Changes made, as `METHOD path`. */
	writes: string[];
	/** Every Authorization header seen. */
	seen: string[];
	handle: (request: Request) => Promise<Response> | null;
	dohOf: (url: URL) => Response | null;
};

const ok = (result: unknown): Response => Response.json({ success: true, errors: [], messages: [], result });
const failed = (status: number, code: number, message: string): Response => Response.json({ success: false, errors: [{ code, message }], messages: [], result: null }, { status });

function needOf(path: string): Permission {
	if (path.startsWith("/accounts/")) return "workers";
	if (path.includes("/dns_records")) return "dns";
	if (path.includes("/email/routing/rules")) return "routingRules";
	return path.includes("/email/routing") ? "zoneSettings" : "zone";
}

export function cloudflareFake(): CloudflareFake {
	let next = 0;
	const id = (): string => `r${String((next += 1)).padStart(31, "0")}`;
	const fake: CloudflareFake = { zones: [], records: [], routing: new Set(), catchAll: new Map(), literal: 0, scripts: new Map(), lacking: new Set(), writes: [], seen: [], handle: () => null, dohOf: () => null };
	const answer = async (request: Request, url: URL): Promise<Response> => {
		fake.seen.push(request.headers.get("authorization") ?? "");
		if (request.headers.get("authorization") !== `Bearer ${CF_TOKEN}`) return failed(401, 1000, "Invalid API Token");
		const path = url.pathname.slice(new URL(CLOUDFLARE_API).pathname.length);
		if (fake.lacking.has(needOf(path))) return failed(403, 10000, "Authentication error");
		if (request.method !== "GET") fake.writes.push(`${request.method} ${path}`);
		const [, kind, zoneId, part, ...rest] = path.split("/");
		if (kind === "zones" && !zoneId) {
			const name = url.searchParams.get("name");
			return ok(fake.zones.filter((zone) => zone.name === name).map((zone) => ({ ...zone, account: { id: CF_ACCOUNT } })));
		}
		if (kind === "accounts") {
			const script = rest[1] ?? "";
			const there = fake.scripts.get(script);
			if (request.method === "PUT") {
				const form = await request.formData();
				const metadata = JSON.parse(await (form.get("metadata") as Blob).text()) as FakeScript["metadata"];
				fake.scripts.set(script, { metadata, module: await (form.get("relay.js") as Blob).text(), workersDev: true });
				return ok({ id: script });
			}
			if (!there) return failed(404, 10007, "This Worker does not exist on your account.");
			if (request.method === "POST") there.workersDev = ((await request.json()) as { enabled: boolean }).enabled;
			return ok({ enabled: there.workersDev, previews_enabled: false });
		}
		const sent = request.method === "GET" ? null : ((await request.json()) as Record<string, unknown>);
		const at = rest.join("/");
		if (part === "dns_records" && request.method === "GET") {
			return ok(fake.records.filter((one) => one.type === url.searchParams.get("type") && one.name === url.searchParams.get("name.exact")));
		}
		if (part === "dns_records") {
			const written = { ...(sent as Omit<FakeRecord, "id">), id: rest[0] ?? id() };
			fake.records = [...fake.records.filter((one) => one.id !== written.id), written];
			return ok(written);
		}
		if (at === "routing" && request.method === "GET") return ok({ enabled: fake.routing.has(zoneId ?? ""), id: "s1", name: "x" });
		if (at === "routing/dns") {
			fake.routing.add(zoneId ?? "");
			const name = fake.zones.find((zone) => zone.id === zoneId)?.name ?? "";
			CLOUDFLARE_MX.forEach((host, index) => fake.records.push({ id: id(), type: "MX", name, content: host, priority: index + 1, comment: null }));
			return ok({ enabled: true });
		}
		if (at === "routing/rules/catch_all") {
			if (sent) fake.catchAll.set(zoneId ?? "", sent as Rule);
			return ok(fake.catchAll.get(zoneId ?? "") ?? { enabled: false, actions: [{ type: "drop" }], matchers: [{ type: "all" }] });
		}
		if (at === "routing/rules") return ok(Array.from({ length: fake.literal }, () => ({ enabled: true, matchers: [{ type: "literal", field: "to", value: "x" }], actions: [] })));
		return failed(404, 7003, "No route for the URI");
	};
	fake.handle = (request) => (request.url.startsWith(CLOUDFLARE_API) ? answer(request, new URL(request.url)) : null);
	fake.dohOf = (url) => {
		if (url.host !== "cloudflare-dns.com") return null;
		const type = url.searchParams.get("type") as RecordType;
		const name = url.searchParams.get("name");
		const found = fake.records.filter((one) => one.type === type && one.name === name);
		const data = found.map((one) => (type === "MX" ? `${one.priority ?? 10} ${one.content}.` : one.content));
		return Response.json({ Status: data.length > 0 ? 0 : 3, Answer: data.map((one) => ({ type: RECORD[type], data: one })) });
	};
	return fake;
}
