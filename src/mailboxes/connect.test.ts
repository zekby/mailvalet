import { expect, test } from "bun:test";
import { addUser, createD1 } from "../testing/d1.ts";
import { NOW, testEnv, USER } from "../testing/mcp.ts";
import { connectMailbox } from "./connect.ts";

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
