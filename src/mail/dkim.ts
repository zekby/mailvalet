// DKIM and DMARC for one received mail with mailauth's narrow imports, every lookup over DNS over HTTPS (src/core/dns.ts):
// a Worker has no resolver. Bounded in bytes, signatures and lookups, so a crafted mail costs a fixed amount at most. The gate
// checks mail this way when it came through a door that writes no Authentication-Results it can trust (src/gate/inbound.ts).
// scripts/compat/check.ts runs the same code bundled as a Worker in workerd.
import { Buffer } from "node:buffer";
import { dkimVerify } from "mailauth/lib/dkim/verify";
import { dmarc } from "mailauth/lib/dmarc";
import { FOUND, hostOf, lookup, NO_SUCH_NAME, type RecordType, txtOf } from "../core/dns.ts";
import { GATE_BYTES_MAX } from "../gate/limits.ts";

/** Past this a mail is not checked at all: the most the gate takes. */
export const RAW_BYTES_MAX = GATE_BYTES_MAX;
/** DNS questions one mail may ask: a key per signature, then DMARC's record, tree walk and domain test. */
export const LOOKUPS_MAX = 20;
/** DKIM signatures checked in one mail; the rest are not looked at. */
export const SIGNATURES_MAX = 5;
const KEY_BITS_MIN = 1024;

/** The record types DKIM and DMARC ask for; any other question is refused. */
const ASKED = new Set<RecordType>(["TXT", "A", "CNAME"]);

/** The error codes of Node's resolver, which mailauth reads to tell "no record" from "could not ask". */
export type LookupCode = "ENOTFOUND" | "ENODATA" | "ESERVFAIL" | "ELIMIT" | "ENOTIMP";
type Resolver = ((name: string, type: string) => Promise<string[][] | string[]>) & { used: () => number };

function failed(code: LookupCode, name: string): Error {
	return Object.assign(new Error(`${code} ${name}`), { code });
}

/** A resolver in the shape of `dns.promises.resolve` that asks at most `max` questions. */
export function resolverOf(max: number): Resolver {
	let used = 0;
	const resolve = async (name: string, type: string): Promise<string[][] | string[]> => {
		if (!ASKED.has(type as RecordType)) throw failed("ENOTIMP", name);
		if (used >= max) throw failed("ELIMIT", name);
		used += 1;
		const answer = await lookup(name, type as RecordType);
		if (!answer || (answer.status !== FOUND && answer.status !== NO_SUCH_NAME)) throw failed("ESERVFAIL", name);
		if (answer.status === NO_SUCH_NAME) throw failed("ENOTFOUND", name);
		if (answer.data.length === 0) throw failed("ENODATA", name);
		if (type === "TXT") return answer.data.map((one) => [txtOf(one)]);
		return type === "CNAME" ? answer.data.map(hostOf) : answer.data;
	};
	return Object.assign(resolve, { used: () => used });
}

export type Signed = { domain: string; result: string; aligned: boolean };
/**
 * `dkim`: each signature checked. `dmarc`: the verdict, "none" when the From domain has no policy. `domain`: the From domain the
 * verdict is for (RFC 9989 header.from), null when the mail names none.
 */
export type Verdict = { dkim: Signed[]; dmarc: string; domain: string | null; lookups: number };

/** The verdict for one raw mail at `now`; null when the mail is too large to check. */
export async function checkMail(raw: string | Uint8Array, now: Date): Promise<Verdict | null> {
	const bytes = typeof raw === "string" ? Buffer.from(raw) : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
	if (bytes.byteLength > RAW_BYTES_MAX) return null;
	const resolver = resolverOf(LOOKUPS_MAX);
	const dkim = await dkimVerify(bytes, { resolver, minBitLength: KEY_BITS_MIN, maxSignatures: SIGNATURES_MAX, curTime: now });
	const passing = dkim.results.filter((one) => one.status.result === "pass" && one.signingDomain);
	const verdict = await dmarc({
		headerFrom: dkim.headerFrom,
		fromFields: dkim.fromFields,
		fromSyntax: dkim.fromSyntax,
		spfDomains: [],
		dkimDomains: passing.map((one) => ({ id: one.id, domain: one.signingDomain ?? "", aligned: one.status.aligned, underSized: one.status.underSized })),
		resolver,
	});
	return {
		dkim: dkim.results.map((one) => ({ domain: one.signingDomain ?? "", result: one.status.result, aligned: Boolean(one.status.aligned) })),
		dmarc: verdict ? verdict.status.result : "none",
		domain: verdict ? (verdict.status.header?.from?.toLowerCase().replace(/\.$/, "") ?? null) : null,
		lookups: resolver.used(),
	};
}

/** Whether a verdict may change on a later try: DNS did not answer for DMARC, or for a key while nothing passed. */
export const temporary = (verdict: Verdict): boolean => verdict.dmarc === "temperror" || (verdict.dmarc !== "pass" && verdict.dkim.some((one) => one.result === "temperror"));
