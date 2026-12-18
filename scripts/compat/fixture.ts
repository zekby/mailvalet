// A mail signed for a made-up shop, a tampered copy of it, and a stand-in for the hosts the probe reaches (the DNS over HTTPS
// resolver and Resend's API), so the compatibility check and its tests run with no network and give the same answer each time.
import { generateKeyPairSync } from "node:crypto";
import { dkimSign } from "mailauth/lib/dkim/sign";
import { DOH, RECORD, type RecordType } from "../../src/core/dns.ts";

export const SIGNER = "shop.example.com";
export const SELECTOR = "probe";
export const NOW = new Date("2026-12-18T10:00:00Z");
/** The id the Resend stand-in gives each mail it takes. */
export const SENT_ID = "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794";
/** DNS writes a TXT record as quoted strings of at most 255 bytes (RFC 1035 3.3.14). */
const TXT_STRING_MAX = 255;

/** What the stand-in resolver answers: `TYPE name` to record data as DNS over HTTPS writes it. */
export type Records = Map<string, string[]>;
export type Fixture = { signed: string; tampered: string; records: Records };

const messageOf = (signer: string): string =>
	[
		`From: Shop <orders@${signer}>`,
		"To: someone@example.org",
		"Subject: Your order",
		"Date: Fri, 18 Dec 2026 10:00:00 +0000",
		`Message-ID: <1@${signer}>`,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=utf-8",
		"",
		"Your order is on its way.",
		"",
	].join("\r\n");

function quoted(text: string): string {
	const strings: string[] = [];
	for (let at = 0; at < text.length; at += TXT_STRING_MAX) strings.push(`"${text.slice(at, at + TXT_STRING_MAX)}"`);
	return strings.join(" ");
}

type Key = { signing: string; published: string };

function freshKey(): Key {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	return { signing: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), published: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
}

/** The mail from `signer` signed with `key` at `signTime`, and the signer's key, DMARC policy and address in DNS. */
async function signedBy(signer: string, signTime: Date, key: Key): Promise<{ signed: string; records: Records }> {
	const message = messageOf(signer);
	const { signatures } = await dkimSign(message, { signTime, signatureData: [{ signingDomain: signer, selector: SELECTOR, privateKey: key.signing }] });
	const records: Records = new Map([
		[`TXT ${SELECTOR}._domainkey.${signer}`, [quoted(`v=DKIM1; k=rsa; p=${key.published}`)]],
		[`TXT _dmarc.${signer}`, [quoted("v=DMARC1; p=reject")]],
		[`A ${signer}`, ["192.0.2.10"]],
	]);
	return { signed: signatures + message, records };
}

/** A fresh key, the shop's mail signed with it at `signTime`, and the shop's key, DMARC policy and address in DNS. */
export async function fixture(signTime: Date = NOW): Promise<Fixture> {
	const { signed, records } = await signedBy(SIGNER, signTime, freshKey());
	return { signed, tampered: signed.replace("on its way", "cancelled"), records };
}

/** The same mail from each of `signers`, in order, each signed for its own domain with one fresh key, and all their records. */
export async function fixturesBy(signers: readonly string[], signTime: Date = NOW): Promise<{ signed: string[]; records: Records }> {
	const key = freshKey();
	const each = await Promise.all(signers.map((signer) => signedBy(signer, signTime, key)));
	return { signed: each.map((one) => one.signed), records: new Map(each.flatMap((one) => [...one.records])) };
}

/** Answers like the DNS over HTTPS resolver and Resend's API; anything else is a 404, so a stray request shows. */
export function standIn(records: Records): (request: Request) => Promise<Response> {
	const named = new Set([...records.keys()].map((key) => key.slice(key.indexOf(" ") + 1)));
	return async (request) => {
		const url = new URL(request.url);
		if (`${url.origin}${url.pathname}` === DOH) {
			const name = url.searchParams.get("name") ?? "";
			const type = url.searchParams.get("type") as RecordType;
			const data = records.get(`${type} ${name}`) ?? [];
			return Response.json({ Status: named.has(name) ? 0 : 3, Answer: data.map((one) => ({ name, type: RECORD[type], TTL: 300, data: one })) });
		}
		if (url.origin === "https://api.resend.com" && url.pathname === "/emails" && request.method === "POST") {
			const body = (await request.json()) as { to?: unknown };
			return Array.isArray(body.to) || typeof body.to === "string" ? Response.json({ id: SENT_ID }) : Response.json({ message: "to" }, { status: 422 });
		}
		return new Response(null, { status: 404 });
	};
}
