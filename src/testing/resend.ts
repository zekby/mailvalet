// A stand-in for the part of Resend's API a domain uses (src/domains/resend.ts, src/gate/carriers/resend.ts): domains with their
// capabilities, records, verification and connect link, webhooks and sending, for one key. Any other key is refused as Resend
// refuses it. A domain's status follows its records as Resend's does: all verified, some (`partially_verified`), or none.
export const RESEND_TEST_KEY = "re_testkey_0123456789";
export const RESEND_MX = "inbound-smtp.us-east-1.amazonaws.com";
export const HOOK_SECRET = `whsec_${btoa("0123456789abcdef0123456789abcdef")}`;
export const CONNECT_URL = "https://dnshost.net/connect/resend";

export type FakeCapabilities = { receiving: string; sending: string };

export type ResendFake = {
	/** Requests seen, as `METHOD path`. */
	seen: string[];
	domains: { id: string; name: string; capabilities: FakeCapabilities }[];
	/** Webhook endpoints by id. */
	hooks: Map<string, string>;
	sent: Record<string, unknown>[];
	/** Whether the domain's sending records are verified at Resend. */
	verified: boolean;
	/** Whether its receiving record is verified at Resend. */
	receives: boolean;
	/** Whether Resend answers every request with a server error. */
	down: boolean;
	/** The status the next send answers with, then 200. */
	sendFails: number | null;
	/** Maximum domains returned per `GET /domains` page, to test cursor pagination. */
	pageSize: number;
	/** Answers a request to Resend's API; null for any other host. */
	handle: (request: Request) => Promise<Response> | null;
};

const refused = (status: number, message: string): Response => Response.json({ statusCode: status, name: "error", message }, { status });
const SENDING = [
	{ record: "SPF", name: "send", type: "MX", value: "feedback-smtp.us-east-1.amazonses.com", priority: 10, ttl: "Auto" },
	{ record: "SPF", name: "send", type: "TXT", value: "v=spf1 include:amazonses.com ~all", ttl: "Auto" },
	{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=MIGfMA0GCSqGSIb3DQEB", ttl: "Auto" },
];
const TRACKING = { record: "Tracking", name: "links", type: "CNAME", value: "links.resend.dev", ttl: "Auto", status: "not_started" };
const statusOf = (verified: boolean): string => (verified ? "verified" : "pending");

export function resendFake(key = RESEND_TEST_KEY): ResendFake {
	const fake: ResendFake = { seen: [], domains: [], hooks: new Map(), sent: [], verified: true, receives: true, down: false, sendFails: null, pageSize: 100, handle: () => null };
	const detail = (one: ResendFake["domains"][number]) => {
		const receiving = one.capabilities.receiving === "enabled" ? [{ record: "Receiving", name: "", type: "MX", value: RESEND_MX, priority: 10, ttl: "Auto", status: statusOf(fake.receives) }] : [];
		const sending = one.capabilities.sending === "enabled" ? SENDING.map((record) => ({ ...record, status: statusOf(fake.verified) })) : [];
		const checked = [...receiving, ...sending].map((record) => record.status === "verified");
		const status = checked.every(Boolean) ? "verified" : checked.some(Boolean) ? "partially_verified" : "not_started";
		return { object: "domain", id: one.id, name: one.name, status, capabilities: one.capabilities, records: [...receiving, ...sending, TRACKING] };
	};
	const capabilitiesOf = (body: Record<string, unknown> | null, base: FakeCapabilities): FakeCapabilities => ({ ...base, ...(body?.capabilities as Partial<FakeCapabilities> | undefined) });
	const answer = async (request: Request, url: URL): Promise<Response> => {
		const path = url.pathname;
		if (fake.down) return refused(500, "Internal server error");
		if (request.headers.get("authorization") !== `Bearer ${key}`) return refused(401, "API key is invalid");
		const [, kind, id, more] = path.split("/");
		const text = request.method === "GET" || request.method === "DELETE" ? "" : await request.text();
		const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
		const domain = fake.domains.find((one) => one.id === id);
		if (kind === "domains" && !id && request.method === "GET") {
			const requested = Number(url.searchParams.get("limit"));
			const size = Number.isFinite(requested) && requested > 0 ? Math.min(requested, fake.pageSize) : fake.pageSize;
			const after = url.searchParams.get("after");
			const afterIndex = after ? fake.domains.findIndex((one) => one.id === after) : -1;
			if (after && afterIndex < 0) return refused(400, "Unknown cursor");
			const start = afterIndex + 1;
			const page = fake.domains.slice(start, start + size);
			return Response.json({ object: "list", has_more: start + page.length < fake.domains.length, data: page.map((one) => ({ id: one.id, name: one.name })) });
		}
		if (kind === "domains" && !id && request.method === "POST") {
			const made = { id: `rd${fake.domains.length + 1}`, name: String(body?.name), capabilities: capabilitiesOf(body, { receiving: "enabled", sending: "enabled" }) };
			fake.domains.push(made);
			return Response.json({ ...detail(made), records: [] });
		}
		if (kind === "domains" && domain && more === "connect-link") return Response.json({ supported: true, dns_provider: "DNS Host", links: [{ purpose: "mail", url: CONNECT_URL }] });
		if (kind === "domains" && domain && more === "verify" && request.method === "POST") return Response.json({ object: "domain", id: domain.id });
		if (kind === "domains" && domain && request.method === "PATCH") {
			domain.capabilities = capabilitiesOf(body, domain.capabilities);
			return Response.json({ object: "domain", id: domain.id });
		}
		if (kind === "domains" && domain && request.method === "GET") return Response.json(detail(domain));
		if (kind === "webhooks" && !id && request.method === "POST") {
			const made = `wh${fake.hooks.size + 1}`;
			fake.hooks.set(made, String(body?.endpoint));
			return Response.json({ object: "webhook", id: made, signing_secret: HOOK_SECRET });
		}
		if (kind === "webhooks" && id && request.method === "DELETE") return fake.hooks.delete(id) ? Response.json({ object: "webhook", id, deleted: true }) : refused(404, "Webhook not found");
		if (kind === "emails" && !id && request.method === "POST") {
			const status = fake.sendFails;
			fake.sendFails = null;
			if (status !== null) return refused(status, "Sending refused");
			fake.sent.push(body ?? {});
			return Response.json({ id: `sent${fake.sent.length}` });
		}
		return refused(404, "Not found");
	};
	fake.handle = (request) => {
		const url = new URL(request.url);
		if (url.origin !== "https://api.resend.com") return null;
		fake.seen.push(`${request.method} ${url.pathname}`);
		return answer(request, url);
	};
	return fake;
}
