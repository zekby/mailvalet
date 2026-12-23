import { expect, test } from "bun:test";
import { allows, daySpent, LEVELS, matches, outOfView, RULES, rulesOf, type Seen, sendGate, sendRefusal } from "./rules.ts";

const NOW = 1_800_000_000;
const seen = (over: Partial<Seen> = {}): Seen => ({ folders: ["inbox"], from: ["ada@there.example"], to: ["me@example.com"], receivedAt: NOW - 100, verified: true, hidden: false, ...over });

test("each level opens exactly its kinds of call", () => {
	const opened = Object.fromEntries(LEVELS.map((level) => [level, (["list", "codes", "read", "draft", "organize", "send"] as const).filter((need) => allows(level, {}, need))]));
	expect(opened).toEqual({
		codes: ["list", "codes"],
		read: ["list", "read"],
		draft: ["list", "read", "draft", "organize"],
		ask: ["list", "read", "draft", "organize", "send"],
		full: ["list", "read", "draft", "organize", "send"],
	});
	expect(allows("read", { codes: true }, "codes")).toBe(true);
	expect(sendGate("ask")).toBe("ask");
	expect(sendGate("full")).toBe("run");
});

test("a pattern matches an exact address or an exact domain, never a subdomain or a look-alike", () => {
	expect(matches(["ada@there.example"], "Ada@There.Example")).toBe(true);
	expect(matches(["*@there.example"], "bob@there.example")).toBe(true);
	expect(matches(["*@there.example"], "bob@mail.there.example")).toBe(false);
	expect(matches(["*@there.example"], "bob@nothere.example")).toBe(false);
	expect(matches(["*@there.example"], "there.example")).toBe(false);
	expect(matches(["*@there.example"], '"x@there.example"@evil.example')).toBe(false);
});

test("a sender rule opens only mail whose sender the server verified", () => {
	const rules = { from: ["*@there.example"] };
	expect(outOfView(rules, seen(), NOW)).toBeNull();
	expect(outOfView(rules, seen({ verified: false }), NOW)).toBe("unverified");
	expect(outOfView(rules, seen({ from: ["ada@elsewhere.example"] }), NOW)).toBe("from");
});

test("folder, recipient and day rules each narrow the view", () => {
	expect(outOfView({}, seen({ hidden: true }), NOW)).toBe("folder");
	expect(outOfView({ folders: ["trash"] }, seen({ folders: ["trash"], hidden: true }), NOW)).toBeNull();
	expect(outOfView({ folders: ["bills"] }, seen(), NOW)).toBe("folder");
	expect(outOfView({ to: ["support@example.com"] }, seen(), NOW)).toBe("to");
	expect(outOfView({ to: ["me@example.com"] }, seen(), NOW)).toBeNull();
	expect(outOfView({ days: 1 }, seen({ receivedAt: NOW - 2 * 86_400 }), NOW)).toBe("days");
});

test("a send is refused for a foreign sender, an outside recipient, a non-answer, or past the day's count", () => {
	const own = ["me@example.com", "alias@example.com"];
	const out = { from: "me@example.com", recipients: ["ada@there.example"], answered: null };
	expect(sendRefusal({}, out, own, 0)).toBeNull();
	expect(sendRefusal({}, { ...out, recipients: [] }, own, 0)?.whole).toContain("no recipient");
	expect(sendRefusal({}, { ...out, from: "ceo@example.com" }, own, 0)?.whole).toContain("not an address of this mailbox");
	expect(sendRefusal({ send: { from: ["alias@example.com"] } }, out, own, 0)?.whole).toContain("only as alias@example.com");
	expect(sendRefusal({ send: { to: ["*@there.example"] } }, { ...out, recipients: ["ada@there.example", "x@evil.example"] }, own, 0)?.whole).toContain("x@evil.example");
	expect(sendRefusal({ send: { replyOnly: true } }, out, own, 0)?.whole).toContain("only answer mail");
	expect(sendRefusal({ send: { replyOnly: true } }, { ...out, answered: { people: ["ada@there.example"], received: true } }, own, 0)).toBeNull();
	expect(sendRefusal({ send: { replyOnly: true } }, { ...out, recipients: ["eve@evil.example"], answered: { people: ["ada@there.example"], received: true } }, own, 0)?.whole).toContain("eve@evil.example");
	expect(sendRefusal({}, out, own, 50)?.whole).toContain("50 mails");
	expect(sendRefusal({ send: { perDay: 2 } }, out, own, 2)?.whole).toContain("2 mails");
});

test("stored rules that do not fit are no rules at all, apart from rules that narrow nothing", () => {
	expect(rulesOf(null)).toBeNull();
	expect(rulesOf("")).toBeNull();
	expect(rulesOf("{}")).toEqual({});
	expect(rulesOf('{"days":3}')).toEqual({ days: 3 });
	for (const bad of ["{", "[]", '"x"', '{"unknown":1}', '{"from":["not a pattern"]}', '{"send":{"perDay":0}}']) expect([bad, rulesOf(bad)]).toEqual([bad, null]);
	expect(RULES.safeParse({ send: { from: ["*@example.com"] } }).success).toBe(false);
});

test("the rules say why a mail is out of view, and which send rule refused", () => {
	expect(outOfView({}, seen(), NOW)).toBeNull();
	expect(outOfView({ folders: ["bills"] }, seen(), NOW)).toBe("folder");
	expect(outOfView({ from: ["*@else.example"] }, seen(), NOW)).toBe("from");
	expect(outOfView({ from: ["*@there.example"] }, seen({ verified: false }), NOW)).toBe("unverified");
	expect(outOfView({ to: ["you@example.com"] }, seen(), NOW)).toBe("to");
	expect(outOfView({ days: 1 }, seen({ receivedAt: NOW - 2 * 86_400 }), NOW)).toBe("days");
	const own = ["me@example.com", "alias@example.com"];
	const out = { from: "me@example.com", recipients: ["ada@there.example"], answered: null };
	expect(sendRefusal({}, { ...out, recipients: [] }, own, 0)?.block).toBeNull();
	expect(sendRefusal({ send: { from: ["alias@example.com"] } }, out, own, 0)?.block).toBe("send_from");
	expect(sendRefusal({ send: { replyOnly: true } }, out, own, 0)?.block).toBe("send_reply");
	expect(sendRefusal({ send: { replyOnly: true } }, { ...out, recipients: ["eve@evil.example"], answered: { people: ["ada@there.example"], received: true } }, own, 0)?.block).toBe("send_reply");
	expect(sendRefusal({ send: { to: ["*@else.example"] } }, out, own, 0)?.block).toBe("send_to");
	expect(sendRefusal({}, out, own, 50)?.block).toBe("send_cap");
	expect(daySpent({}).block).toBe("send_cap");
});
