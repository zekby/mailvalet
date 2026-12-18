// A stand-in for the part of Resend's API a domain uses (src/domains/resend.ts, src/gate/carriers/resend.ts): domains, their
// records and connect link, webhooks and sending, for one key. Any other key is refused as Resend refuses it.
export const RESEND_TEST_KEY = "re_testkey_0123456789";
export const RESEND_MX = "inbound-smtp.us-east-1.amazonaws.com";
export const HOOK_SECRET = `whsec_${btoa("0123456789abcdef0123456789abcdef")}`;
export const CONNECT_URL = "https://dnshost.net/connect/resend";

export type ResendFake = {
	/** Requests seen, as `METHOD path`. */
	seen: string[];
	domains: { id: string; name: string }[];
	/** Webhook endpoints by id. */
	hooks: Map<string, string>;
	sent: Record<string, unknown>[];
	/** Whether the domain's sending records are verified at Resend. */
	verified: boolean;
	/** The status the next send answers with, then 200. */
	sendFails: number | null;
	/** Answers a request to Resend's API; null for any other host. */
	handle: (request: Request) => Promise<Response> | null;
};

const refused = (status: number, message: string): Response => Response.json({ statusCode: status, name: "error", message }, { status });

export function resendFake(key = RESEND_TEST_KEY): ResendFake {
	const fake: ResendFake = { seen: [], domains: [], hooks: new Map(), sent: [], verified: true, sendFails: null, handle: () => null };
	const detail = (one: { id: string; name: string }) => ({
		object: "domain",
		id: one.id,
		name: one.name,
		status: fake.verified ? "verified" : "pending",
		capabilities: { sending: "enabled", receiving: "enabled" },
		records: [
			{ record: "Receiving", name: "", type: "MX", value: RESEND_MX, priority: 10, ttl: "Auto", status: "verified" },
			{ record: "SPF", name: "send", type: "MX", value: "feedback-smtp.us-east-1.amazonses.com", priority: 10, ttl: "Auto", status: "verified" },
			{ record: "SPF", name: "send", type: "TXT", value: "v=spf1 include:amazonses.com ~all", ttl: "Auto", status: "verified" },
			{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=MIGfMA0GCSqGSIb3DQEB", ttl: "Auto", status: "verified" },
			{ record: "Tracking", name: "links", type: "CNAME", value: "links.resend.dev", ttl: "Auto", status: "not_started" },
		],
	});
	const answer = async (request: Request, path: string): Promise<Response> => {
		if (request.headers.get("authorization") !== `Bearer ${key}`) return refused(401, "API key is invalid");
		const [, kind, id, more] = path.split("/");
		const body = request.method === "GET" || request.method === "DELETE" ? null : ((await request.json()) as Record<string, unknown>);
		const domain = fake.domains.find((one) => one.id === id);
		if (kind === "domains" && !id && request.method === "GET") return Response.json({ object: "list", has_more: false, data: fake.domains.map((one) => ({ id: one.id, name: one.name })) });
		if (kind === "domains" && !id && request.method === "POST") {
			const made = { id: `rd${fake.domains.length + 1}`, name: String(body?.name) };
			fake.domains.push(made);
			return Response.json({ ...detail(made), records: [] });
		}
		if (kind === "domains" && domain && more === "connect-link") return Response.json({ supported: true, dns_provider: "DNS Host", links: [{ purpose: "mail", url: CONNECT_URL }] });
		if (kind === "domains" && domain && request.method === "PATCH") return Response.json({ object: "domain", id: domain.id });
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
		return answer(request, url.pathname);
	};
	return fake;
}
