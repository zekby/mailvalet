// The gate's stamp holds only for the inbox, the headers and the verdict it was made with, under this copy's key.
import { expect, test } from "bun:test";
import { latin1 } from "../mail/headers.ts";
import type { Header } from "../mail/model.ts";
import { bodyDigest, canonical, gateKey, STAMP, stampLine, stampOf } from "./stamp.ts";

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 9).toString("base64");

const HEADERS: Header[] = [
	{ name: "From", value: " Shop <billing@shop.example>" },
	{ name: "To", value: " bot@agents.example.com" },
	{ name: "Reply-To", value: " billing@shop.example" },
	{ name: "Subject", value: " Your invoice" },
	{ name: "Message-ID", value: " <m1@shop.example>" },
	{ name: "Content-Type", value: " text/plain; charset=utf-8" },
	{ name: "Content-Disposition", value: " inline" },
	{ name: "OTP-Token", value: " 123456" },
];

async function stamped(inbox = "inbox1", dmarc = true, key = KEY): Promise<Header[]> {
	const line = await stampLine(await gateKey(key), { inbox, at: 1_700_000_000, dmarc, body: bodyDigest(new TextEncoder().encode("Hello\r\n")) }, HEADERS);
	return [{ name: STAMP, value: line.slice(STAMP.length + 1) }, ...HEADERS];
}

test("a stamp holds for its inbox and tells its verdict", async () => {
	const found = await stampOf(await gateKey(KEY), "inbox1", await stamped());
	expect(found).toMatchObject({ inbox: "inbox1", dmarc: true });
	expect((await stampOf(await gateKey(KEY), "inbox1", await stamped("inbox1", false)))?.dmarc).toBe(false);
});

test("a stamp of another inbox, another key, or changed headers does not hold", async () => {
	const key = await gateKey(KEY);
	expect(await stampOf(key, "inbox2", await stamped())).toBeNull();
	expect(await stampOf(key, "inbox1", await stamped("inbox1", true, OTHER_KEY))).toBeNull();
	const headers = await stamped();
	for (const name of ["From", "Reply-To", "Subject", "Message-ID", "Content-Type", "Content-Disposition", "OTP-Token"]) {
		const changed = headers.map((one) => (one.name === name ? { ...one, value: `${one.value}x` } : one));
		expect(await stampOf(key, "inbox1", changed)).toBeNull();
	}
	// The body turned into a file, or a file renamed, is read another way (src/imap/mime.ts).
	const attached = headers.map((one) => (one.name === "Content-Disposition" ? { ...one, value: ' attachment; filename="invoice.pdf"' } : one));
	expect(await stampOf(key, "inbox1", attached)).toBeNull();
	// A second From or Content-Disposition, a Cc added, or the verdict turned around.
	expect(await stampOf(key, "inbox1", [...headers.filter((one) => one.name !== "Content-Disposition"), { name: "Content-Disposition", value: " inline" }, { name: "Content-Disposition", value: " attachment" }])).toBeNull();
	expect(await stampOf(key, "inbox1", [...headers, { name: "From", value: " evil@else.example" }])).toBeNull();
	expect(await stampOf(key, "inbox1", [...headers, { name: "Cc", value: " someone@else.example" }])).toBeNull();
	const flipped = headers.map((one) => (one.name === STAMP ? { ...one, value: one.value.replace("d=pass", "d=none") } : one));
	expect(await stampOf(key, "inbox1", flipped)).toBeNull();
});

test("two stamps, or none, hold nothing", async () => {
	const key = await gateKey(KEY);
	const headers = await stamped();
	expect(await stampOf(key, "inbox1", [headers[0] as Header, ...headers])).toBeNull();
	expect(await stampOf(key, "inbox1", HEADERS)).toBeNull();
	expect(await stampOf(key, "inbox1", undefined)).toBeNull();
});

test("a header reads the same folded or unfolded, as JMAP and IMAP give it", () => {
	expect(canonical(" Your\r\n\tinvoice ")).toBe(canonical(" Your invoice"));
});

test("a header reads the same raw in UTF-8, read byte for byte, or encoded by the landing server, and a changed letter counts", () => {
	const raw = " Gr\u00fc\u00dfe f\u00fcr Sie";
	const byteForByte = latin1(new TextEncoder().encode(raw));
	expect(canonical(byteForByte)).toBe(canonical(raw));
	expect(canonical(" =?UTF-8?B?R3LDvMOfZQ==?= =?UTF-8?Q?_f=C3=BCr?= Sie")).toBe(canonical(raw));
	expect(canonical(" Gr\u00fc\u00dfe f\u00f6r Sie")).not.toBe(canonical(raw));
	expect(canonical(" Caf\u0065\u0301 bill")).toBe(canonical(" Caf\u00e9 bill"));
});

test("a stamp holds for a subject the landing server encoded again", async () => {
	const key = await gateKey(KEY);
	const raw: Header[] = [{ name: "Subject", value: latin1(new TextEncoder().encode(" Gr\u00fc\u00dfe")) }];
	const line = await stampLine(key, { inbox: "inbox1", at: 1, dmarc: true, body: "b" }, raw);
	const kept: Header[] = [{ name: STAMP, value: line.slice(STAMP.length + 1) }, { name: "Subject", value: " =?UTF-8?B?R3LDvMOfZQ==?=" }];
	expect(await stampOf(key, "inbox1", kept)).not.toBeNull();
	expect(await stampOf(key, "inbox1", [kept[0] as Header, { name: "Subject", value: " =?UTF-8?B?R3LDvMOfRQ==?=" }])).toBeNull();
});

test("the body digest does not change with line endings, and does with the text", () => {
	const digest = (text: string) => bodyDigest(new TextEncoder().encode(text));
	expect(digest("Hello\r\nthere\r\n")).toBe(digest("Hello\nthere\n\n"));
	expect(digest("Hello\r\nthere\r\n")).not.toBe(digest("Hello\r\nthere!\r\n"));
	expect(digest("\r\n\r\n")).toBe(digest(""));
});
