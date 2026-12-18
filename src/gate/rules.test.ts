// Who may hold an inbox on a domain, what an inbox's address is, who may write to one, and what a grant on one opens.
import { expect, test } from "bun:test";
import { ACCEPT, admits } from "./accept.ts";
import { baseOf, folderNameOf, inboxAddress } from "./address.ts";
import { domainsOf, gateDomains, mayHold } from "./domains.ts";
import { heldInInbox } from "./scope.ts";

test("GATE_DOMAINS gives each domain to one person; a domain named twice goes to no one", () => {
	const env = { GATE_DOMAINS: "agents.example.com=Me@Example.com, shared.example=a@example.com, shared.example=b@example.com, bad, x.example=*@example.com" };
	expect([...gateDomains(env)]).toEqual([["agents.example.com", "me@example.com"]]);
	expect(mayHold(env, "bot@agents.example.com", "me@example.com")).toBe(true);
	expect(mayHold(env, "bot@agents.example.com", "other@example.com")).toBe(false);
	expect(mayHold(env, "bot@sub.agents.example.com", "me@example.com")).toBe(false);
	expect(mayHold(env, "bot@shared.example", "a@example.com")).toBe(false);
	expect(domainsOf(env, "ME@example.com")).toEqual(["agents.example.com"]);
	expect(gateDomains({}).size).toBe(0);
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

test("a grant on an inbox sees its folder only, sends as its address only, and stops at draft without a carrier", () => {
	const inbox = { address: "Bot@agents.example.com", folderId: "f1" };
	expect(heldInInbox({ level: "full", rules: {} }, inbox, true)).toEqual({ level: "full", rules: { folders: ["f1"], send: { from: ["bot@agents.example.com"] } } });
	expect(heldInInbox({ level: "full", rules: {} }, inbox, false)?.level).toBe("draft");
	expect(heldInInbox({ level: "read", rules: {} }, inbox, false)?.level).toBe("read");
	// Stored rules only narrow: a folder or address of the landing mailbox opens nothing.
	expect(heldInInbox({ level: "read", rules: { folders: ["inbox"], send: { from: ["me@example.com"] } } }, inbox, true)?.rules).toMatchObject({ folders: [], send: { from: [] } });
	expect(heldInInbox({ level: "read", rules: {} }, { ...inbox, folderId: null }, true)).toBeNull();
});
