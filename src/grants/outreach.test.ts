import { expect, test } from "bun:test";
import type { Said } from "../core/said.ts";
import { loosens, outreachOf, roomOf, strangersOf } from "./outreach.ts";
import { mailRefusal, noneRefusal, outreachLine, reachedRefusal } from "./outreach-said.ts";
import { type Outgoing, rulesOf } from "./rules.ts";

const NOW = 1_800_000_000;
const HOUR = 3600;
const DAY = 24 * HOUR;
const OWN = ["me@example.com", "sales@example.com"];
const out = (recipients: string[], answered: Outgoing["answered"] = null): Outgoing => ({ from: "me@example.com", recipients, answered });
/** A refusal's parts, as a plain object. */
const told = (said: Said | null) => said && { block: said.block, message: said.message, more: said.more };
const NOBODY = { day: [], mine: [], addresses: [], domains: [] };

test("outreach is mail to people who are not in a received mail it answers", () => {
	expect(strangersOf(out(["Ada@There.example", "ada@there.example", "sales@example.com"]), OWN, {})).toEqual(["ada@there.example"]);
	const people = ["ada@there.example", "bob@there.example"];
	expect(strangersOf(out(["ada@there.example", "bob@there.example"], { people, received: true }), OWN, {})).toEqual([]);
	// Someone the agent adds to an answer is a stranger; the others are not.
	expect(strangersOf(out(["ada@there.example", "eve@else.example"], { people, received: true }), OWN, {})).toEqual(["eve@else.example"]);
	// Answering a mail the mailbox sent itself is one more mail to someone who never wrote.
	expect(strangersOf(out(["ada@there.example"], { people, received: false }), OWN, {})).toEqual(["ada@there.example"]);
	expect(strangersOf(out(["ada@there.example", "x@team.example"]), OWN, { known: ["*@team.example"] })).toEqual(["ada@there.example"]);
});

test("a mail past the people or links of one mail is refused, and an answer never is", () => {
	const limits = { perMail: 2, links: 1 };
	expect(mailRefusal(limits, 2, 1)).toBeNull();
	expect(told(mailRefusal(limits, 3, 0))).toMatchObject({ block: "outreach_people", message: expect.stringContaining("may reach 2 people, and this draft reaches 3") });
	expect(told(mailRefusal(limits, 1, 2))).toMatchObject({ block: "outreach_links", message: expect.stringContaining("may hold 1 link, and this draft holds 2") });
	expect(mailRefusal({ links: 0 }, 1, 1)?.block).toBe("outreach_links");
	expect(mailRefusal(limits, 1, null)?.message).toContain("too long");
	expect(mailRefusal(limits, 0, 9)).toBeNull();
	expect(mailRefusal({}, 50, null)).toBeNull();
});

test("the counts of a day and an hour say when there is room again", () => {
	const day = [NOW - 20 * HOUR, NOW - 2 * HOUR, NOW - 60];
	const reached = { ...NOBODY, day, mine: [NOW - 60] };
	expect(reachedRefusal({ perDay: 4 }, {}, 1, reached, NOW)).toBeNull();
	const full = told(reachedRefusal({ perDay: 4 }, {}, 2, reached, NOW));
	expect(full).toMatchObject({ block: "outreach_cap", more: null });
	expect(full?.message).toContain(new Date((NOW + 4 * HOUR) * 1000).toISOString());
	expect(reachedRefusal({ perHour: 2 }, {}, 1, reached, NOW)).toBeNull();
	expect(reachedRefusal({ perHour: 1 }, {}, 1, reached, NOW)?.message).toContain(new Date((NOW - 60 + HOUR) * 1000).toISOString());
	// No wait makes room for more people than the limit itself.
	expect(reachedRefusal({ perDay: 4 }, {}, 5, NOBODY, NOW)?.message).toContain("This draft alone reaches 5");
	// The agent's own share counts its own sends only.
	expect(reachedRefusal({}, { send: { outreachPerDay: 1 } }, 1, reached, NOW)?.message).toContain("This agent may reach 1 person");
	expect(reachedRefusal({}, { send: { outreachPerDay: 2 } }, 1, reached, NOW)).toBeNull();
	// A limit lowered under what was already sent.
	expect(reachedRefusal({ perDay: 1 }, {}, 1, reached, NOW)?.message).toContain(new Date((NOW - 60 + DAY) * 1000).toISOString());
});

test("of several limits, the one that waits longest says when", () => {
	const day = [NOW - DAY + 300, NOW - 300];
	const said = reachedRefusal({ perDay: 2, perHour: 1 }, {}, 1, { ...NOBODY, day }, NOW)?.message;
	expect(said).toContain("in one hour");
	expect(said).toContain(new Date((NOW - 300 + HOUR) * 1000).toISOString());
	const again = { ...NOBODY, addresses: [{ who: "ada@there.example", at: NOW - DAY }], domains: [{ who: "there.example", at: NOW - DAY }] };
	expect(reachedRefusal({ addressDays: 2, domainDays: 7 }, {}, 1, again, NOW)?.more).toContain(`there.example (free from ${new Date((NOW + 6 * DAY) * 1000).toISOString()})`);
	expect(reachedRefusal({ addressDays: 7, perMail: 9, perDay: 1 }, {}, 2, again, NOW)?.message).toContain("This draft alone reaches 2");
});

test("0 people a day is no outreach at all, for the mailbox or for one agent, and an answer still goes", () => {
	const share = { send: { outreachPerDay: 0 } };
	expect(told(noneRefusal({ perDay: 0 }, {}, 1))).toMatchObject({ block: "outreach_cap", message: expect.stringContaining("This mailbox sends no outreach") });
	expect(noneRefusal({ perDay: 5 }, share, 1)?.message).toContain("This agent may send no outreach");
	for (const [limits, rules, strangers] of [[{ perDay: 0 }, share, 0], [{ perDay: 1 }, {}, 1], [{}, {}, 1]] as const) expect(noneRefusal(limits, rules, strangers)).toBeNull();
	expect(outreachLine({ perDay: 0, links: 1 }, undefined, 0)).toContain("This agent may send none.");
	expect(outreachLine({ perDay: 5 }, 0, 0)).toContain("This agent may send none.");
	expect(loosens({ perDay: 0 }, { perDay: 1 })).toBe(true);
});

test("the room left is the least of the day's, the hour's and the agent's own", () => {
	const reached = { day: [NOW - 20 * HOUR, NOW - 2 * HOUR, NOW - 60], mine: [NOW - 60] };
	expect(roomOf({ perDay: 20 }, {}, reached, NOW)).toBe(17);
	expect(roomOf({ perDay: 20, perHour: 5 }, {}, reached, NOW)).toBe(4);
	expect(roomOf({ perDay: 20, perHour: 5 }, { send: { outreachPerDay: 2 } }, reached, NOW)).toBe(1);
	// A limit lowered under what was already sent.
	expect(roomOf({ perDay: 2 }, {}, reached, NOW)).toBe(0);
	expect(roomOf({ addressDays: 7, links: 1 }, {}, reached, NOW)).toBeNull();
	expect(outreachLine({ perDay: 20 }, undefined, 17)).toContain("Room now: 17 people.");
});

test("limits are loosened by a higher count, a shorter wait, one left out or one more known", () => {
	const before = { perDay: 20, links: 0, addressDays: 7, known: ["*@team.example"] };
	for (const same of [before, { ...before, perDay: 19 }, { ...before, addressDays: 8 }, { ...before, perHour: 5 }, { ...before, known: undefined }]) expect([same, loosens(before, same)]).toEqual([same, false]);
	for (const more of [{}, { ...before, perDay: 21 }, { ...before, links: 1 }, { ...before, addressDays: 6 }, { ...before, links: undefined }, { ...before, known: ["*@team.example", "x@y.example"] }]) expect([more, loosens(before, more)]).toEqual([more, true]);
	expect(loosens({}, { perDay: 20, domainDays: 1 })).toBe(false);
	expect(loosens(null, before)).toBe(true);
});

test("an agent is not told whom the person listed as known", () => {
	expect(outreachLine({ links: 1, known: ["ada@team.example"] }, undefined, null)).not.toContain("team.example");
	expect(outreachLine({ known: ["ada@team.example"] }, undefined, null)).toBeNull();
});

test("someone reached before is named only in the part nothing keeps", () => {
	const said = told(reachedRefusal({ addressDays: 7 }, {}, 1, { ...NOBODY, addresses: [{ who: "ada@there.example", at: NOW - DAY }] }, NOW));
	expect(said).toMatchObject({ block: "outreach_repeat", more: expect.stringContaining("ada@there.example") });
	expect(said?.message).not.toContain("@");
	expect(said?.more).toContain(new Date((NOW + 6 * DAY) * 1000).toISOString());
	const domain = told(reachedRefusal({ domainDays: 1 }, {}, 1, { ...NOBODY, domains: [{ who: "there.example", at: NOW }] }, NOW));
	expect(domain).toMatchObject({ block: "outreach_repeat", more: expect.stringContaining("there.example") });
	expect(domain?.message).not.toContain("there.example");
});

test("limits that do not fit are no limits to run by", () => {
	expect(outreachOf("{}")).toEqual({});
	expect(outreachOf('{"perDay":20,"links":0,"known":["*@Team.example"]}')).toEqual({ perDay: 20, links: 0, known: ["*@team.example"] });
	for (const bad of ["", "{", "[]", '{"perWeek":1}', '{"perDay":-1}', '{"perHour":0}', '{"addressDays":91}', '{"known":["team"]}']) expect([bad, outreachOf(bad)]).toEqual([bad, null]);
	expect(rulesOf('{"send":{"outreachPerDay":5}}')).toEqual({ send: { outreachPerDay: 5 } });
	expect(rulesOf('{"send":{"outreachPerDay":-1}}')).toBeNull();
});
