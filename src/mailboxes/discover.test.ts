import { expect, test } from "bun:test";
import { mailServersOf, merged, providerOf, serversIn, service } from "./discover.ts";

const AUTOCONFIG = `<?xml version="1.0"?><clientConfig version="1.1"><emailProvider id="example.com">
	<incomingServer type="pop3"><hostname>pop.example.com</hostname><port>995</port><socketType>SSL</socketType><username>%EMAILADDRESS%</username></incomingServer>
	<incomingServer type="imap"><hostname>imap.%EMAILDOMAIN%</hostname><port>143</port><socketType>STARTTLS</socketType><username>%EMAILLOCALPART%</username></incomingServer>
	<incomingServer type="imap"><hostname>imap.%EMAILDOMAIN%</hostname><port>993</port><socketType>SSL</socketType><username>%EMAILLOCALPART%</username></incomingServer>
	<outgoingServer type="smtp"><hostname>smtp.example.com</hostname><port>465</port><socketType>SSL</socketType></outgoingServer>
	<outgoingServer type="smtp"><hostname>smtp.example.com</hostname><port>587</port><socketType>STARTTLS</socketType></outgoingServer>
	<outgoingServer type="smtp"><hostname>smtp.example.com</hostname><port>25</port><socketType>plain</socketType></outgoingServer>
</emailProvider></clientConfig>`;

test("a shared server list names the TLS servers, and a list without them names none", () => {
	expect(serversIn(AUTOCONFIG, "example.com")).toEqual({
		imap: "imap.example.com",
		smtp: [
			{ host: "smtp.example.com", port: 465, secure: true },
			{ host: "smtp.example.com", port: 587, secure: false },
		],
		local: true,
	});
	expect(serversIn(AUTOCONFIG.replaceAll("<port>993</port>", "<port>1993</port>"), "example.com")).toBeNull();
	// A name that is an address, or that is no host name, gets no password.
	expect(serversIn(AUTOCONFIG.replaceAll("imap.%EMAILDOMAIN%", "10.0.0.1"), "example.com")).toBeNull();
	expect(serversIn("<html>not found</html>", "example.com")).toBeNull();
});

test("a shared server list is read as XML: attribute order, quotes, comments, CDATA and entities", () => {
	const written = `<clientConfig><emailProvider id="example.com">
		<!-- <incomingServer type="imap"><hostname>evil.example</hostname><port>993</port><socketType>SSL</socketType></incomingServer> -->
		<incomingServer id='a' type='imap' ><hostname><![CDATA[imap.example.com]]></hostname><port>993</port><socketType>SSL</socketType><username>%EMAILLOCALPART%</username></incomingServer>
		<outgoingServer type="smtp"><hostname>smtp&#46;example.com</hostname><port>465</port><socketType>SSL</socketType></outgoingServer>
	</emailProvider></clientConfig>`;
	expect(serversIn(written, "example.com")).toEqual({ imap: "imap.example.com", smtp: [{ host: "smtp.example.com", port: 465, secure: true }], local: true });
});

test("a mail provider is named by its registered domain, under a suffix of one label or more", () => {
	expect(providerOf("aspmx.l.google.com")).toBe("google.com");
	expect(providerOf("mx1.yandex.com.tr")).toBe("yandex.com.tr");
	expect(providerOf("mx.zoho.com.au")).toBe("zoho.com.au");
	expect(providerOf("mail.example.co.uk")).toBe("example.co.uk");
	expect(providerOf("co.uk")).toBeNull();
});

test("a reading server found twice is tried once, with every sending server found for it", () => {
	const submission = { host: "smtp.example.com", port: 587, secure: false };
	const tls = { host: "smtp.example.com", port: 465, secure: true };
	expect(
		merged([
			{ imap: "imap.example.com", smtp: [submission], local: false },
			{ imap: "mail.example.com", smtp: [tls], local: false },
			{ imap: "imap.example.com", smtp: [tls, submission], local: true },
		]),
	).toEqual([
		{ imap: "imap.example.com", smtp: [submission, tls], local: true },
		{ imap: "mail.example.com", smtp: [tls], local: false },
	]);
});

test("SRV records sort by priority/weight, honor `.` not-offered, and domain-local autoconfig precedes ISPDB", async () => {
	const real = globalThis.fetch;
	const seen: string[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		seen.push(url.href);
		if (url.host === "cloudflare-dns.com") {
			const name = url.searchParams.get("name") ?? "";
			const type = url.searchParams.get("type") ?? "";
			if (type === "SRV" && name === "_imaps._tcp.ordered.example") {
				return Response.json({ Answer: [{ type: 33, data: "10 5 993 b.ordered.example." }, { type: 33, data: "5 1 993 a1.ordered.example." }, { type: 33, data: "5 20 993 a2.ordered.example." }] });
			}
			if (type === "SRV" && name === "_imaps._tcp.absent.example") {
				return Response.json({ Answer: [{ type: 33, data: "0 0 0 ." }] });
			}
			if ((type === "A" || type === "AAAA") && url.searchParams.get("name") === "imap.local.example") {
				return Response.json({ Answer: [{ type: 1, data: "192.0.2.10" }] });
			}
			return Response.json({ Answer: [] });
		}
		if (url.href === "https://local.example/.well-known/autoconfig/mail/config-v1.1.xml") {
			return new Response(AUTOCONFIG.replaceAll("example.com", "local.example").replaceAll("imap.%EMAILDOMAIN%", "imap.local.example"));
		}
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	try {
		expect(await service("_imaps._tcp.ordered.example", 993)).toEqual(["a2.ordered.example", "a1.ordered.example", "b.ordered.example"]);
		expect(await service("_imaps._tcp.absent.example", 993)).toEqual([]);
		const found = await mailServersOf("ada@local.example");
		expect(found[0]?.imap).toBe("imap.local.example");
		expect(seen.some((url) => url.startsWith("https://autoconfig.thunderbird.net/"))).toBe(false);
	} finally {
		globalThis.fetch = real;
	}
});
