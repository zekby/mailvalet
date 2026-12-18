// Whole mails of a shop that signs its mail, as the fake JMAP server (jmap.ts) gives them to `raw`, and the shop's DNS over HTTPS
// answers: what a sender rule checks on a mailbox whose server's results Mailvalet does not trust (src/mail/sender-check.ts).
import { fixture, fixturesBy, type Records, standIn } from "../../scripts/compat/fixture.ts";
import { DOH } from "../core/dns.ts";
import type { Address } from "../mail/model.ts";
import type { Fake } from "./jmap.ts";

/** Long before any clock a test runs at, so no signature is from the future. */
const SIGNED_AT = new Date("2026-01-01T00:00:00Z");
/** The From the shop's mail is signed for, and a sender rule for the shop. */
export const SHOP: Address[] = [{ name: "Shop", email: "orders@shop.example.com" }];
export const SHOP_RULE = ["*@shop.example.com"];

/** `signed`: the shop's mail as it signed it. `tampered`: changed after. `unsigned`: the same mail without its signature. */
export type ShopMail = { signed: string; tampered: string; unsigned: string; records: Records };

export async function shopMail(): Promise<ShopMail> {
	const mail = await fixture(SIGNED_AT);
	return { ...mail, unsigned: mail.signed.slice(mail.signed.indexOf("From: Shop <")) };
}

/** The shop's mail as sent from `orders@` each of `domains`, each signed for its own domain, and their records. */
export const mailsFrom = (domains: readonly string[]): Promise<{ signed: string[]; records: Records }> => fixturesBy(domains, SIGNED_AT);

/**
 * `put`: the whole mail the server gives for a mail id, and the size it claims (its own by default). `reads`: how many whole mails
 * were asked for. `asked`: each DNS question, as `TYPE name`. `refuse`: the server turns the password down for whole mails.
 */
export type Raws = { put: (id: string, bytes: string | Uint8Array, claimed?: number) => void; reads: () => number; asked: string[]; refuse: () => void };

const RAW_PROPERTIES = JSON.stringify(["blobId", "size"]);
type Call = [string, { ids?: string[]; properties?: string[] }, string];

/** Puts whole mails and the shop's DNS in front of the fake server's `fetch`. A mail without `put` has none. */
export function withRaws(fake: Fake, records: Records): Raws {
	const sizes = new Map<string, number>();
	const asked: string[] = [];
	const dns = standIn(records);
	const inner = globalThis.fetch;
	let reads = 0;
	let refused = false;
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (`${url.origin}${url.pathname}` === DOH) {
			asked.push(`${url.searchParams.get("type")} ${url.searchParams.get("name")}`);
			return dns(new Request(url));
		}
		const calls = url.pathname === "/jmap/" && typeof init.body === "string" ? (JSON.parse(init.body) as { methodCalls: Call[] }).methodCalls : [];
		const [name, args, tag] = calls[0] ?? [];
		if (calls.length !== 1 || name !== "Email/get" || JSON.stringify(args?.properties) !== RAW_PROPERTIES) return inner(input, init);
		reads += 1;
		if (refused) return new Response(null, { status: 401 });
		const id = args?.ids?.[0] ?? "";
		const size = sizes.get(id);
		return Response.json({ methodResponses: [["Email/get", { list: size === undefined ? [] : [{ id, blobId: `raw-${id}`, size }] }, tag]] });
	}) as typeof fetch;
	return {
		put: (id, bytes, claimed) => {
			const whole = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
			fake.blobs.set(`raw-${id}`, whole);
			sizes.set(id, claimed ?? whole.byteLength);
		},
		reads: () => reads,
		asked,
		refuse: () => {
			refused = true;
		},
	};
}
