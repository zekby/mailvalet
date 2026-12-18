// DKIM and DMARC through mailauth's narrow imports with the DNS over HTTPS resolver of src/mail/dkim.ts, and its bounds.
// scripts/compat/check.ts runs the same probe bundled as a Worker in workerd.
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Fixture, fixture, NOW, SIGNER, standIn } from "../scripts/compat/fixture.ts";
import { checkMail, LOOKUPS_MAX, RAW_BYTES_MAX, resolverOf } from "./mail/dkim.ts";
import { probe } from "../scripts/compat/probe.ts";

let mail: Fixture;
let asked: string[];
const real = globalThis.fetch;

beforeAll(async () => {
	mail = await fixture();
});

beforeEach(() => {
	asked = [];
	const answer = standIn(mail.records);
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		asked.push(new URL(request.url).searchParams.get("name") ?? request.url);
		return answer(request);
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

test("a signed mail passes DKIM aligned with its From domain, and DMARC, with each key read over DNS over HTTPS", async () => {
	const verdict = await checkMail(mail.signed, NOW);
	expect(verdict?.dkim).toEqual([{ domain: SIGNER, result: "pass", aligned: true }]);
	expect(verdict?.dmarc).toBe("pass");
	expect(verdict?.domain).toBe(SIGNER);
	expect(asked).toContain(`probe._domainkey.${SIGNER}`);
	expect(asked).toContain(`_dmarc.${SIGNER}`);
	expect(verdict?.lookups).toBeLessThanOrEqual(LOOKUPS_MAX);
});

test("a mail changed after signing fails DKIM, and so DMARC under the shop's reject policy", async () => {
	const verdict = await checkMail(mail.tampered, NOW);
	expect(verdict?.dkim.map((one) => one.result)).not.toContain("pass");
	expect(verdict?.dmarc).toBe("fail");
});

test("a mail past the size bound is not checked and asks DNS nothing", async () => {
	expect(await checkMail("x".repeat(RAW_BYTES_MAX + 1), NOW)).toBeNull();
	expect(asked).toEqual([]);
});

test("the resolver asks at most its budget, refuses other record types, and reads NXDOMAIN and empty answers as Node does", async () => {
	const resolve = resolverOf(3);
	expect(await resolve(`_dmarc.${SIGNER}`, "TXT")).toEqual([["v=DMARC1; p=reject"]]);
	await expect(resolve("nothing.example.net", "TXT")).rejects.toMatchObject({ code: "ENOTFOUND" });
	await expect(resolve(SIGNER, "TXT")).rejects.toMatchObject({ code: "ENODATA" });
	await expect(resolve(SIGNER, "MX")).rejects.toMatchObject({ code: "ENOTIMP" });
	await expect(resolve(SIGNER, "A")).rejects.toMatchObject({ code: "ELIMIT" });
	expect(resolve.used()).toBe(3);
	expect(asked).toHaveLength(3);
});

test("a long DKIM key split over several TXT strings is joined back", async () => {
	const [[key = ""] = []] = (await resolverOf(1)(`probe._domainkey.${SIGNER}`, "TXT")) as string[][];
	expect(key.startsWith("v=DKIM1; k=rsa; p=")).toBe(true);
	expect(key).not.toContain('"');
	expect(mail.records.get(`TXT probe._domainkey.${SIGNER}`)?.[0]).toContain('" "');
});

test("the probe's Resend, Standard Webhooks and papaparse parts answer under Bun", async () => {
	const found = await probe({ signed: mail.signed, tampered: mail.tampered, now: NOW.toISOString() });
	expect(found.resend.error).toBeNull();
	expect(found.webhooks).toEqual({ verified: true, forgedRefused: true });
	expect(found.papaparse.csv).toContain(`"'=HYPERLINK`);
	expect(found.papaparse.rows[1]?.[1]).toBe(`'=HYPERLINK("https://example.org")`);
	expect(found.mailauth.overBudget).toBe("ELIMIT");
});
