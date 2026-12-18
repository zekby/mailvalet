// DKIM and DMARC for one received mail with mailauth's narrow imports, every lookup over DNS over HTTPS (src/core/dns.ts):
// a Worker has no resolver. Bounded in bytes, signatures and lookups, so a crafted mail costs a fixed amount at most. The gate
// checks mail this way when it came through a door that writes no Authentication-Results it can trust (src/gate/inbound.ts), and
// so does a sender rule on a mailbox whose server writes none (src/mail/sender-check.ts).
// scripts/compat/check.ts runs the same code bundled as a Worker in workerd.
import { Buffer } from "node:buffer";
import { dkimVerify } from "mailauth/lib/dkim/verify";
import { dmarc } from "mailauth/lib/dmarc";
import { type Answer, FOUND, hostOf, lookup, NO_SUCH_NAME, type RecordType, txtOf } from "../core/dns.ts";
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
/** Asks DNS one question; null when no answer came. */
export type Asker = (name: string, type: RecordType) => Promise<Answer | null>;

function failed(code: LookupCode, name: string): Error {
	return Object.assign(new Error(`${code} ${name}`), { code });
}

/** A resolver in the shape of `dns.promises.resolve` that asks at most `max` questions, each through `ask`. */
export function resolverOf(max: number, ask: Asker = lookup): Resolver {
	let used = 0;
	const resolve = async (name: string, type: string): Promise<string[][] | string[]> => {
		if (!ASKED.has(type as RecordType)) throw failed("ENOTIMP", name);
		if (used >= max) throw failed("ELIMIT", name);
		used += 1;
		const answer = await ask(name, type as RecordType);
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
 * verdict is for (RFC 9989 header.from), null when the mail names none. `from`: every address of the From header fields, lowercased,
 * `fromFields` how many From fields there are, `fromSyntax` whether they parse by RFC 5322.
 */
export type Verdict = { dkim: Signed[]; dmarc: string; domain: string | null; from: string[]; fromFields: number; fromSyntax: string; lookups: number };

/**
 * `ask`: how DNS is asked, shared by a piece of work. `passOnly`: only a pass matters, so DMARC is not asked when no signature passed.
 * `lookups`: DNS questions this mail may ask.
 */
export type Checking = { ask?: Asker; passOnly?: boolean; lookups?: number };

/** The verdict for one raw mail at `now`; null when the mail is too large to check. */
export async function checkMail(raw: string | Uint8Array, now: Date, { ask = lookup, passOnly = false, lookups = LOOKUPS_MAX }: Checking = {}): Promise<Verdict | null> {
	const bytes = typeof raw === "string" ? Buffer.from(raw) : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
	if (bytes.byteLength > RAW_BYTES_MAX) return null;
	const resolver = resolverOf(lookups, ask);
	const dkim = await dkimVerify(bytes, { resolver, minBitLength: KEY_BITS_MIN, maxSignatures: SIGNATURES_MAX, curTime: now });
	const passing = dkim.results.filter((one) => one.status.result === "pass" && one.signingDomain);
	const signed = dkim.results.map((one) => ({ domain: one.signingDomain ?? "", result: one.status.result, aligned: Boolean(one.status.aligned) }));
	const sender = { from: dkim.headerFrom.map((one) => one.toLowerCase()), fromFields: dkim.fromFields, fromSyntax: dkim.fromSyntax };
	// Without SPF, DMARC passes only through a passing signature: with none, it fails without its record being asked for.
	if (passOnly && passing.length === 0) return { dkim: signed, dmarc: "fail", domain: null, ...sender, lookups: resolver.used() };
	const verdict = await dmarc({
		headerFrom: dkim.headerFrom,
		fromFields: dkim.fromFields,
		fromSyntax: dkim.fromSyntax,
		spfDomains: [],
		dkimDomains: passing.map((one) => ({ id: one.id, domain: one.signingDomain ?? "", aligned: one.status.aligned, underSized: one.status.underSized })),
		resolver,
	});
	return {
		dkim: signed,
		dmarc: verdict ? verdict.status.result : "none",
		domain: verdict ? (verdict.status.header?.from?.toLowerCase().replace(/\.$/, "") ?? null) : null,
		...sender,
		lookups: resolver.used(),
	};
}

/** Whether a verdict may change on a later try: DNS did not answer for DMARC, or for a key while nothing passed. */
export const temporary = (verdict: Verdict): boolean => verdict.dmarc === "temperror" || (verdict.dmarc !== "pass" && verdict.dkim.some((one) => one.result === "temperror"));
