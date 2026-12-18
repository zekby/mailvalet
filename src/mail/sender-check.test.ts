// Mailvalet's own sender check, for a mailbox whose server's results it does not trust: DKIM and DMARC of the whole mail, bounded
// for one piece of work, and unverified whenever it could not prove a pass.
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Fixture, fixture, NOW, standIn } from "../../scripts/compat/fixture.ts";
import { checkMail, type Verdict } from "./dkim.ts";
import type { MailHead } from "./model.ts";
import { CHECK_BYTES_MAX, CHECKS_AT_ONCE, CHECKS_MAX, LOOKUPS_A_CHECK, passedFrom, senderChecks, sharedLookups } from "./sender-check.ts";
import { MailServerError, type MailServer } from "./server.ts";

const SHOP = "orders@shop.example.com";
const KEY = "TXT probe._domainkey.shop.example.com";
const POLICY = "TXT _dmarc.shop.example.com";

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
		const url = new URL(request.url);
		asked.push(`${url.searchParams.get("type")} ${url.searchParams.get("name")}`);
		return answer(request);
	}) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

const unsigned = (): string => mail.signed.slice(mail.signed.indexOf("From: Shop <"));

/** A head as the mail server read it, From `from`. */
const head = (id: string, from: string[] = [SHOP]): MailHead => ({
	id,
	threadId: id,
	mailboxIds: { inbox: true },
	keywords: {},
	from: from.map((email) => ({ name: null, email })),
	to: null,
	cc: null,
	replyTo: null,
	subject: null,
	receivedAt: "2026-12-18T10:00:00Z",
	preview: "",
	hasAttachment: false,
	messageId: null,
	references: null,
});

type Whole = Record<string, string | Uint8Array | MailServerError>;

/** Checks over a server whose `raw` gives these whole mails or throws these faults, with the ids it was asked for. */
function checksOf(whole: Whole, atOnce: number = CHECKS_AT_ONCE.jmap) {
	const reads: string[] = [];
	const raw: MailServer["raw"] = async (id) => {
		reads.push(id);
		const got = whole[id];
		if (got instanceof MailServerError) throw got;
		return got === undefined ? null : typeof got === "string" ? new TextEncoder().encode(got) : got;
	};
	return { check: senderChecks({ raw }, atOnce, () => NOW), reads };
}

test("a mail signed for its From domain passes, and each mail and each DNS question of a piece of work is checked once", async () => {
	const { check, reads } = checksOf({ a: mail.signed, b: mail.signed });
	expect(await check([head("a"), head("b"), head("a")])).toEqual([true, true, true]);
	expect(await check([head("b")])).toEqual([true]);
	expect(reads).toEqual(["a", "b"]);
	expect(asked.filter((one) => one === KEY)).toHaveLength(1);
	expect(asked.filter((one) => one === POLICY)).toHaveLength(1);
	expect(new Set(asked).size).toBe(asked.length);
});

test("an unsigned or changed mail fails without DMARC being asked", async () => {
	const { check } = checksOf({ plain: unsigned(), changed: mail.tampered });
	expect(await check([head("plain"), head("changed")])).toEqual([false, false]);
	expect(asked).not.toContain(POLICY);
});

test("a mail past 1 MiB, one the server would not give and one it has not are unverified, and ask DNS nothing", async () => {
	const tooLarge = new MailServerError("method", "The mail is larger than Mailvalet reads.", "tooLarge");
	const { check, reads } = checksOf({ big: new Uint8Array(CHECK_BYTES_MAX + 1), large: tooLarge });
	expect(await check([head("big"), head("large"), head("gone")])).toEqual([false, false, false]);
	expect(reads).toEqual(["big", "large", "gone"]);
	expect(asked).toEqual([]);
});

test("a login refused or a server that does not answer ends the work, so the mailbox can be marked to connect again", async () => {
	for (const fault of ["refused", "unreachable"] as const) {
		const { check } = checksOf({ down: new MailServerError(fault, "No.") });
		await expect(check([head("down")])).rejects.toMatchObject({ fault });
	}
});

test("the address checked must be the one the server read: another of the domain, two addresses or two From fields prove nothing", async () => {
	const twoFields = `From: Billing <billing@shop.example.com>\r\n${mail.signed}`;
	const { check, reads } = checksOf({ a: mail.signed, two: twoFields });
	expect(await check([head("a", ["ceo@shop.example.com"]), head("a", [SHOP, "x@shop.example.com"]), head("two"), head("a")])).toEqual([false, false, false, true]);
	expect(reads).toEqual(["a", "two"]);
	expect(await check([head("none", [])])).toEqual([false]);
	expect(reads).toHaveLength(2);
});

test("past its budget a piece of work reads no more whole mails", async () => {
	const whole: Whole = Object.fromEntries(Array.from({ length: CHECKS_MAX + 2 }, (_, at) => [`m${at}`, mail.signed]));
	const { check, reads } = checksOf(whole);
	expect(check.room()).toBe(CHECKS_MAX);
	expect(await check([head("m0"), head("m0", [])])).toEqual([true, false]);
	expect(check.room()).toBe(CHECKS_MAX - 1);
	const verified = await check(Object.keys(whole).map((id) => head(id)));
	expect(verified.slice(0, CHECKS_MAX).every(Boolean)).toBe(true);
	expect(verified.slice(CHECKS_MAX)).toEqual([false, false]);
	expect(reads).toHaveLength(CHECKS_MAX);
	expect(check.room()).toBe(0);
});

test("a mail's check asks DNS at most its own share: past it the mail is unverified", async () => {
	expect(passedFrom(await checkMail(mail.signed, NOW, { passOnly: true, lookups: LOOKUPS_A_CHECK }))).toBe(SHOP);
	expect(passedFrom(await checkMail(mail.signed, NOW, { passOnly: true, lookups: 1 }))).toBeNull();
});

test("DNS of a piece of work asks each question once and no more than its budget; past it a key is not read and nothing passes", async () => {
	const ask = sharedLookups(2);
	expect(await ask("_dmarc.shop.example.com", "TXT")).toMatchObject({ status: 0 });
	expect(await ask("probe._domainkey.shop.example.com", "TXT")).toMatchObject({ status: 0 });
	expect(await ask("shop.example.com", "A")).toBeNull();
	expect(await ask("_DMARC.shop.example.com", "TXT")).toMatchObject({ status: 0 });
	expect(asked).toHaveLength(2);
	expect(ask.asked()).toBe(2);
	expect(passedFrom(await checkMail(mail.signed, NOW, { ask: sharedLookups(0), passOnly: true }))).toBeNull();
	expect(asked).toHaveLength(2);
});

test("only a DMARC pass for the one From, parsed as RFC 5322 says, names an address", () => {
	const pass: Verdict = { dkim: [], dmarc: "pass", domain: "shop.example.com", from: [SHOP], fromFields: 1, fromSyntax: "valid", lookups: 0 };
	expect(passedFrom(pass)).toBe(SHOP);
	const others: Partial<Verdict>[] = [{ dmarc: "temperror" }, { dmarc: "none" }, { dmarc: "fail" }, { fromFields: 2 }, { fromSyntax: "lax" }, { from: [SHOP, "b@shop.example.com"] }, { from: [] }, { domain: "else.example" }];
	for (const other of others) expect(passedFrom({ ...pass, ...other })).toBeNull();
	expect(passedFrom(null)).toBeNull();
});

test("mails are checked a few at a time, and one at a time over IMAP's one connection", async () => {
	for (const atOnce of [CHECKS_AT_ONCE.imap, CHECKS_AT_ONCE.jmap]) {
		let open = 0;
		let most = 0;
		const raw: MailServer["raw"] = async () => {
			open += 1;
			most = Math.max(most, open);
			await new Promise((done) => setTimeout(done, 1));
			open -= 1;
			return null;
		};
		await senderChecks({ raw }, atOnce)(["a", "b", "c", "d", "e"].map((id) => head(id)));
		expect(most).toBe(atOnce);
	}
});
