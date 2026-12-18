import { expect, test } from "bun:test";
import { addressOf, dialThrough } from "../core/dial.ts";
import { type Found, isPublicAddress, NotPublic, publicAddressOf, publicFetch, type Send } from "./egress.ts";

const PUBLIC_V4 = "93.184.216.34";
const PUBLIC_V6 = "2606:4700:4700::1111";
const NAMES: Record<string, Found[]> = {
	"mail.example": [{ address: PUBLIC_V4, family: 4 }],
	"other.example": [{ address: "1.1.1.1", family: 4 }],
	"six.example": [{ address: PUBLIC_V6, family: 6 }],
	"inside.example": [{ address: "10.0.0.5", family: 4 }],
	"mixed.example": [
		{ address: "fd00::1", family: 6 },
		{ address: PUBLIC_V6, family: 6 },
		{ address: "192.168.0.2", family: 4 },
		{ address: PUBLIC_V4, family: 4 },
	],
};
const find = async (host: string): Promise<Found[]> => NAMES[host] ?? [];

type Sent = { url: string; host: string | null; serverName: string | undefined; method: string; authorization: string | null; body: string };

/** A wire that records what would leave, and answers by the address asked. */
function wire(answers: Record<string, () => Response> = {}): { sent: Sent[]; send: Send } {
	const sent: Sent[] = [];
	const send: Send = async (url, init) => {
		const headers = new Headers(init.headers);
		sent.push({
			url,
			host: headers.get("host"),
			serverName: (init as unknown as { tls?: { serverName?: string } }).tls?.serverName,
			method: String(init.method),
			authorization: headers.get("authorization"),
			body: init.body ? new TextDecoder().decode(init.body as ArrayBuffer) : "",
		});
		return (answers[url] ?? (() => new Response("ok")))();
	};
	return { sent, send };
}

const redirectTo = (location: string, status = 302) => (): Response => new Response(null, { status, headers: { location } });

test("isPublicAddress refuses every private and special range, in each spelling", () => {
	const refused = [
		"0.0.0.0",
		"10.1.2.3",
		"100.64.0.1",
		"127.0.0.1",
		"169.254.169.254",
		"172.16.0.1",
		"172.31.255.255",
		"192.168.1.1",
		"224.0.0.1",
		"255.255.255.255",
		"::",
		"::1",
		"::ffff:10.0.0.1",
		"::FFFF:8.8.8.8",
		"0:0:0:0:0:ffff:7f00:1",
		"64:ff9b::a00:1",
		"2002:a00:1::1",
		"fc00::1",
		"fd12:3456::1",
		"fe80::1",
		"fe80::1%eth0",
		"ff02::1",
		"::a00:1",
		"192.31.196.1",
		"192.52.193.1",
		"192.175.48.1",
		"2001:4:112::1",
		"2620:4f:8000::1",
		"3fff::1",
		"5f00::1",
		"fec0::1",
		"0x7f.1",
		"mail.example",
		"",
	];
	for (const address of refused) expect([address, isPublicAddress(address)]).toEqual([address, false]);
	const open = ["1.1.1.1", "8.8.8.8", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1", "192.167.1.1", PUBLIC_V4, PUBLIC_V6, "2a00:1450:4001::200e"];
	for (const address of open) expect([address, isPublicAddress(address)]).toEqual([address, true]);
});

test("publicAddressOf gives the checked address, IPv4 first, and refuses a host with none", async () => {
	expect(await publicAddressOf("8.8.8.8", find)).toBe("8.8.8.8");
	expect(await publicAddressOf(`[${PUBLIC_V6}]`, find)).toBe(PUBLIC_V6);
	expect(await publicAddressOf("mail.example", find)).toBe(PUBLIC_V4);
	expect(await publicAddressOf("six.example", find)).toBe(PUBLIC_V6);
	expect(await publicAddressOf("mixed.example", find)).toBe(PUBLIC_V4);
	for (const host of ["127.0.0.1", "[::1]", "inside.example", "nowhere.example", "localhost"]) {
		await expect(publicAddressOf(host, find)).rejects.toBeInstanceOf(NotPublic);
	}
});

test("publicFetch connects to the address it checked and names the host for TLS", async () => {
	const { sent, send } = wire();
	const fetchPublic = publicFetch({ send, find });

	const response = await fetchPublic("https://mail.example/jmap?x=1", { method: "POST", body: "hi", headers: { authorization: "Basic abc" } });
	expect(response.url).toBe("https://mail.example/jmap?x=1");
	await fetchPublic("https://six.example:8443/");
	await fetchPublic("http://8.8.8.8/plain");

	expect(sent).toEqual([
		{ url: `https://${PUBLIC_V4}/jmap?x=1`, host: "mail.example", serverName: "mail.example", method: "POST", authorization: "Basic abc", body: "hi" },
		{ url: `https://[${PUBLIC_V6}]:8443/`, host: "six.example:8443", serverName: "six.example", method: "GET", authorization: null, body: "" },
		{ url: "http://8.8.8.8/plain", host: "8.8.8.8", serverName: undefined, method: "GET", authorization: null, body: "" },
	]);
});

test("publicFetch sends nothing to a private address, however it is written", async () => {
	const { sent, send } = wire();
	const fetchPublic = publicFetch({ send, find });
	const inside = ["http://169.254.169.254/latest/meta-data", "http://127.0.0.1:8787/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://localhost/", "https://inside.example/"];
	for (const url of inside) await expect(fetchPublic(url)).rejects.toBeInstanceOf(NotPublic);
	await expect(fetchPublic("file:///etc/passwd")).rejects.toBeInstanceOf(TypeError);
	expect(sent).toEqual([]);
});

test("publicFetch checks every redirect it follows", async () => {
	const { sent, send } = wire({
		[`https://${PUBLIC_V4}/to-inside`]: redirectTo("http://inside.example/secret"),
		[`https://${PUBLIC_V4}/to-metadata`]: redirectTo("http://169.254.169.254/", 307),
		[`https://${PUBLIC_V4}/to-other`]: redirectTo("https://other.example/next"),
	});
	const fetchPublic = publicFetch({ send, find });

	await expect(fetchPublic("https://mail.example/to-inside")).rejects.toBeInstanceOf(NotPublic);
	await expect(fetchPublic("https://mail.example/to-metadata", { method: "POST", body: "hi" })).rejects.toBeInstanceOf(NotPublic);
	expect(sent.map((one) => one.url)).toEqual([`https://${PUBLIC_V4}/to-inside`, `https://${PUBLIC_V4}/to-metadata`]);

	// A caller that follows nothing gets the redirect itself.
	const kept = await fetchPublic("https://mail.example/to-inside", { redirect: "manual" });
	expect([kept.status, kept.headers.get("location")]).toEqual([302, "http://inside.example/secret"]);
	await expect(fetchPublic("https://mail.example/to-inside", { redirect: "error" })).rejects.toBeInstanceOf(TypeError);

	// To another public origin: followed there as a GET, without the password of the first.
	sent.length = 0;
	const landed = await fetchPublic("https://mail.example/to-other", { method: "POST", body: "hi", headers: { authorization: "Basic abc" } });
	expect(landed.url).toBe("https://other.example/next");
	expect(sent).toEqual([
		{ url: `https://${PUBLIC_V4}/to-other`, host: "mail.example", serverName: "mail.example", method: "POST", authorization: "Basic abc", body: "hi" },
		{ url: "https://1.1.1.1/next", host: "other.example", serverName: "other.example", method: "GET", authorization: null, body: "" },
	]);
});

test("publicFetch answers this copy's own origin inside the process", async () => {
	const { sent, send } = wire();
	const asked: string[] = [];
	const own = {
		origin: "http://localhost:8787",
		answer: (request: Request): Response => {
			asked.push(`${request.method} ${request.url}`);
			return new Response("mine");
		},
	};
	const fetchPublic = publicFetch({ send, find, own });

	expect(await (await fetchPublic("http://localhost:8787/api/auth/jwks")).text()).toBe("mine");
	expect(asked).toEqual(["GET http://localhost:8787/api/auth/jwks"]);
	// Another port of this machine is not this copy.
	await expect(fetchPublic("http://localhost:9999/")).rejects.toBeInstanceOf(NotPublic);
	expect(sent).toEqual([]);
});

test("a mail socket dials the host's name until a lookup is set, then the address that was checked", async () => {
	expect(await addressOf("inside.example")).toBe("inside.example");
	dialThrough((host) => publicAddressOf(host, find));
	try {
		expect(await addressOf("mail.example")).toBe(PUBLIC_V4);
		await expect(addressOf("inside.example")).rejects.toBeInstanceOf(NotPublic);
		await expect(addressOf("192.168.1.10")).rejects.toBeInstanceOf(NotPublic);
	} finally {
		dialThrough(async (host) => host);
	}
});
