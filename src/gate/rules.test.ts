// Which domains an inbox may be on and what it holds there, what an inbox's address is, who may write to one, and what a grant on one
// opens.
import { expect, test } from "bun:test";
import { type Binding, type Hold, mayHold } from "../domains/hold.ts";
import { domainName, sharedDomains } from "../domains/names.ts";
import { sendRefusal } from "../grants/rules.ts";
import { ACCEPT, admits } from "./accept.ts";
import { baseOf, folderNameOf, inboxAddress } from "./address.ts";
import { heldInInbox } from "./scope.ts";

test("shared domains come from INBOX_DOMAINS; a domain is a registrable ICANN name or a name under one", () => {
	expect(sharedDomains({ INBOX_DOMAINS: "Agents.Example.com, bad, co.uk, agents.example.com, x.example" })).toEqual(["agents.example.com"]);
	expect(sharedDomains({})).toEqual([]);
	expect(domainName("Agents.Example.com.")).toBe("agents.example.com");
	for (const bad of ["co.uk", "localhost", "192.0.2.1", "a..example.com", "-a.example.com"]) expect(domainName(bad)).toBeNull();
});

test("an inbox holds while its binding does: a shared domain the copy still shares, or its person's own proven domain", () => {
	const inbox = { userId: "u1", address: "bot@agents.example.com" };
	const none: Binding = { bound: "i1", shared: null, pausedAt: null, domainId: null, domainName: null, domainOwner: null, ownership: null, sending: null, domainProvider: null, domainCarrier: null };
	const shared: Binding = { ...none, shared: "agents.example.com" };
	const own: Binding = { ...none, domainId: "d1", domainName: "agents.example.com", domainOwner: "u1", ownership: "verified", sending: "ready", domainProvider: "cloudflare", domainCarrier: "cloudflare" };
	const out = {} as SendEmail;
	const env = { INBOX_DOMAINS: "agents.example.com", MAIL_OUT: out };
	expect(mayHold(env, inbox, shared)).toEqual({ kind: "shared", sends: true, paused: false });
	expect(mayHold({ MAIL_OUT: out }, inbox, shared)).toBeNull();
	expect(mayHold({ ...env, INBOX_SENDING: "off" }, inbox, shared)?.sends).toBe(false);
	expect(mayHold(env, inbox, { ...shared, pausedAt: 1 })).toEqual({ kind: "shared", sends: false, paused: true });
	expect(mayHold({ MAIL_OUT: out }, inbox, own)).toEqual({ kind: "own", sends: true, paused: false });
	expect(mayHold({ MAIL_OUT: out }, inbox, { ...own, sending: "off" })?.sends).toBe(false);
	// The copy's Cloudflare sending needs MAIL_OUT; a person's own SMTP or Resend carrier does not, and INBOX_SENDING stops both.
	expect(mayHold({}, inbox, own)?.sends).toBe(false);
	expect(mayHold({}, inbox, { ...own, domainCarrier: "smtp" })?.sends).toBe(true);
	expect(mayHold({ INBOX_SENDING: "off" }, inbox, { ...own, domainCarrier: "resend" })?.sends).toBe(false);
	expect(mayHold({ MAIL_OUT: out }, inbox, { ...own, ownership: "lapsed" })).toBeNull();
	expect(mayHold({ MAIL_OUT: out }, inbox, { ...own, domainOwner: "u2" })).toBeNull();
	expect(mayHold({ MAIL_OUT: out }, { ...inbox, address: "bot@other.example.com" }, own)).toBeNull();
	// A domain the copy shares is never a person's own, and an inbox without a binding holds nothing.
	expect(mayHold(env, inbox, own)).toBeNull();
	expect(mayHold(env, inbox, { ...shared, bound: null })).toBeNull();
});

test("an inbox's address has no tag; mail to a tagged form is mail to the base", () => {
	expect(baseOf("Bot+news@Agents.Example.com")).toBe("bot@agents.example.com");
	expect(baseOf("+x@agents.example.com")).toBeNull();
	expect(baseOf("nobody")).toBeNull();
	expect(inboxAddress("billing-bot@agents.example.com")).toBe(true);
	expect(inboxAddress("bot+x@agents.example.com")).toBe(false);
	expect(inboxAddress("a..b@agents.example.com")).toBe(false);
	expect(folderNameOf("billing.bot@agents.example.com", "Ab_cdEF")).toBe("Mailvalet-billing-bot-Abcd");
});

test("a sender rule names at least one sender: an empty one is refused, never read as anyone", () => {
	expect(ACCEPT.safeParse({ verified: true, from: [] }).success).toBe(false);
	expect(ACCEPT.safeParse({ from: ["not an address"] }).success).toBe(false);
	expect(ACCEPT.safeParse({ from: ["*@shop.example"] }).success).toBe(true);
});

test("who may write: DMARC by default, and a sender rule counts only a verified sender", () => {
	expect(admits({}, ["a@shop.example"], false)).toBe(false);
	expect(admits({}, ["a@shop.example"], true)).toBe(true);
	expect(admits({ verified: false }, ["a@shop.example"], false)).toBe(true);
	expect(admits({ verified: false, from: ["*@shop.example"] }, ["a@shop.example"], false)).toBe(false);
	expect(admits({ from: ["*@shop.example"] }, ["a@shop.example"], true)).toBe(true);
	expect(admits({ from: ["*@shop.example"] }, ["a@other.example"], true)).toBe(false);
});

test("a grant on an inbox sees its folder only, sends as its address only, and stops at draft while it does not send", () => {
	const inbox = { address: "Bot@agents.example.com", folderId: "f1" };
	const sends: Hold = { kind: "own", sends: true, paused: false };
	const silent: Hold = { ...sends, sends: false };
	expect(heldInInbox({ level: "full", rules: {} }, inbox, sends)).toEqual({ level: "full", rules: { folders: ["f1"], send: { from: ["bot@agents.example.com"] } } });
	expect(heldInInbox({ level: "full", rules: {} }, inbox, silent)?.level).toBe("draft");
	expect(heldInInbox({ level: "read", rules: {} }, inbox, silent)?.level).toBe("read");
	// Stored rules only narrow: a folder or address of the landing mailbox opens nothing.
	expect(heldInInbox({ level: "read", rules: { folders: ["inbox"], send: { from: ["me@example.com"] } } }, inbox, sends)?.rules).toMatchObject({ folders: [], send: { from: [] } });
	expect(heldInInbox({ level: "read", rules: {} }, { ...inbox, folderId: null }, sends)).toBeNull();
	// On a shared domain it only answers the verified sender, at most 20 a day whatever was stored.
	const shared = heldInInbox({ level: "full", rules: { send: { perDay: 200, to: ["*@shop.example"] } } }, inbox, { ...sends, kind: "shared" });
	expect(shared?.rules.send).toEqual({ to: ["*@shop.example"], from: ["bot@agents.example.com"], replyOnly: true, senderOnly: true, perDay: 20 });
});

test("a sender-only rule answers the one sender of a verified mail, and no one else", () => {
	const rules = { send: { senderOnly: true } };
	const from = "bot@agents.example.com";
	const out = (recipients: string[], answered: string[] | null) => sendRefusal(rules, { from, recipients, answered: answered && { people: answered, received: true } }, [from], 0);
	expect(out(["a@shop.example"], null)?.message).toContain("passed DMARC");
	expect(out(["a@shop.example", "b@shop.example"], ["a@shop.example"])?.message).toContain("only answer the sender of the mail it answers");
	expect(out(["A@shop.example"], ["a@shop.example"])).toBeNull();
});
