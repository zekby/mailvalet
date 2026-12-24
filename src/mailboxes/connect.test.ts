import { expect, test } from "bun:test";
import { addUser, createD1 } from "../testing/d1.ts";
import { NOW, testEnv, USER } from "../testing/mcp.ts";
import { type ConnectInput, connectMailbox } from "./connect.ts";

type TwoNames = { connect: (input: Partial<ConnectInput>) => ReturnType<typeof connectMailbox>; withPassword: Set<string>; db: ReturnType<typeof createD1> };

/** One mail server on two names, as Stalwart hosts many domains: both give a session, and both name mail.host.example for calls. */
async function onTwoNames(work: (at: TwoNames) => Promise<void>, asksFirst = false): Promise<void> {
	const db = createD1();
	addUser(db, USER);
	const env = testEnv(db);
	const real = globalThis.fetch;
	const withPassword = new Set<string>();
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.host === "cloudflare-dns.com") {
			const taken = url.searchParams.get("name") === "corp.example" && url.searchParams.get("type") === "MX";
			return Response.json({ Answer: taken ? [{ type: 15, data: "10 mx.corp.example." }] : [] });
		}
		if (!["mx.corp.example", "mail.host.example"].includes(url.host)) return new Response(null, { status: 404 });
		const signedIn = new Headers(init.headers).has("authorization");
		if (signedIn) withPassword.add(url.host);
		if (url.pathname === "/.well-known/jmap") return new Response(null, { status: 307, headers: { location: "/jmap/session" } });
		if (asksFirst && !signedIn) return new Response(null, { status: 401 });
		const mail = "urn:ietf:params:jmap:mail";
		return Response.json({
			capabilities: { "urn:ietf:params:jmap:core": {}, [mail]: {} },
			accounts: signedIn ? { a1: { accountCapabilities: { [mail]: {} } } } : {},
			primaryAccounts: signedIn ? { [mail]: "a1" } : {},
			apiUrl: "https://mail.host.example/jmap/",
			downloadUrl: "https://mail.host.example/jmap/download/{accountId}/{blobId}/{name}?accept={type}",
		});
	}) as typeof fetch;
	try {
		await work({ connect: (input) => connectMailbox(env, USER, { address: "me@corp.example", password: "app-password", ...input }, NOW), withPassword, db });
	} finally {
		globalThis.fetch = real;
	}
}

test("a JMAP server that takes calls on another of its names is offered by that name, and only that name gets the password", async () => {
	await onTwoNames(async ({ connect, withPassword, db }) => {
		expect(await connect({})).toMatchObject({ error: "confirm", servers: ["JMAP mail.host.example:443"] });
		expect([...withPassword]).toEqual([]);
		expect(await connect({ approved: "JMAP mail.host.example:443" })).toHaveProperty("id");
		expect([...withPassword]).toEqual(["mail.host.example"]);
		expect(db.sqlite.prepare("SELECT session_url, api_url FROM mailbox").get()).toEqual({ session_url: "https://mail.host.example/.well-known/jmap", api_url: "https://mail.host.example/jmap/" });
	});
});

test("a typed JMAP server that takes calls on another name waits for a yes to that name", async () => {
	await onTwoNames(async ({ connect, withPassword }) => {
		expect(await connect({ server: "mx.corp.example" })).toMatchObject({ error: "confirm", servers: ["JMAP mail.host.example:443"] });
		expect([...withPassword]).toEqual([]);
		expect(await connect({ server: "mx.corp.example", approved: "JMAP mail.host.example:443" })).toHaveProperty("id");
		expect([...withPassword]).toEqual(["mail.host.example"]);
	});
});

test("a server that tells its other name only after the sign-in is not said to be silent", async () => {
	await onTwoNames(async ({ connect, withPassword }) => {
		expect(await connect({ approved: "JMAP mx.corp.example:443" })).toMatchObject({ error: "unreachable", said: expect.stringContaining("takes calls on another address") });
		expect([...withPassword]).toEqual(["mx.corp.example"]);
	}, true);
});

test("a host that only takes a domain's mail gets no password until the person says it is theirs", async () => {
	const db = createD1();
	addUser(db, USER);
	const env = testEnv(db);
	const real = globalThis.fetch;
	/** The hosts a request with a password reached. */
	const withPassword: string[] = [];
	// corp.example's mail is taken by a filtering service that answers like a JMAP server; the domain names no server of its own.
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		const headers = new Headers(input instanceof Request ? input.headers : init.headers);
		if (url.host === "cloudflare-dns.com") {
			const taken = url.searchParams.get("name") === "corp.example" && url.searchParams.get("type") === "MX";
			return Response.json({ Answer: taken ? [{ type: 15, data: "10 mx.filter.example." }] : [] });
		}
		if (headers.has("authorization")) withPassword.push(url.host);
		return new Response(null, { status: url.host === "mx.filter.example" && url.pathname === "/.well-known/jmap" ? 401 : 404 });
	}) as typeof fetch;
	try {
		const asked = await connectMailbox(env, USER, { address: "me@corp.example", password: "app-password" }, NOW);
		expect(asked).toMatchObject({ error: "confirm", servers: ["JMAP mx.filter.example:443"] });
		expect(withPassword).toEqual([]);
		// Another host's yes opens nothing here.
		expect(await connectMailbox(env, USER, { address: "me@corp.example", password: "app-password", approved: "JMAP mail.other.example:443" }, NOW)).toMatchObject({ error: "confirm" });
		expect(withPassword).toEqual([]);
		const changed = await connectMailbox(env, USER, { address: "me@corp.example", password: "app-password", approved: "IMAP mx.filter.example:993 + SMTP mx.filter.example:465" }, NOW);
		expect(changed).toMatchObject({ error: "confirm" });
		expect(withPassword).toEqual([]);
		const told = await connectMailbox(env, USER, { address: "me@corp.example", password: "app-password", approved: "JMAP mx.filter.example:443" }, NOW);
		expect(told).toMatchObject({ error: "refused" });
		expect([...new Set(withPassword)]).toEqual(["mx.filter.example"]);
	} finally {
		globalThis.fetch = real;
	}
});
