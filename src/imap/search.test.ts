import { expect, test } from "bun:test";
import type { Filter } from "../mail/model.ts";
import { asksFiles, exact, inFolder, names, searchOf } from "./search.ts";

const rules: Filter = { operator: "AND", conditions: [{ inMailboxOtherThan: ["Trash", "Junk"] }, { from: "@work.example" }] };

test("a filter says which folders to look in and what is left to ask there", () => {
	expect(inFolder(rules, "Trash")).toBe(false);
	expect(inFolder(rules, "INBOX")).toEqual({ from: "@work.example" });
	expect(inFolder({ inMailboxOtherThan: ["Trash"] }, "INBOX")).toBe(true);
	expect(inFolder(null, "INBOX")).toBe(true);
	const named: Filter = { operator: "AND", conditions: [{ operator: "OR", conditions: [{ inMailbox: "INBOX" }, { inMailbox: "Work" }] }, { text: "plan" }] };
	expect(inFolder(named, "Work")).toEqual({ text: "plan" });
	expect(inFolder(named, "Sent")).toBe(false);
	expect(names(named, "Work")).toBe(true);
	expect(names(named, "Sent")).toBe(false);
});

test("the search finds at least what the filter means", () => {
	expect(searchOf(true)).toEqual({ all: true });
	expect(searchOf({ operator: "AND", conditions: [{ from: "a" }, { subject: "b" }, { notKeyword: "$seen" }, { hasKeyword: "$flagged" }, { hasKeyword: "work" }] })).toEqual({ from: "a", subject: "b", seen: false, flagged: true, keyword: "work" });
	expect(searchOf({ operator: "OR", conditions: [{ to: "a" }, { cc: "a" }] })).toEqual({ or: [{ to: "a" }, { cc: "a" }] });
	// Days, a day wider on each side.
	expect(searchOf({ after: "2026-11-10T11:30:00Z" })).toEqual({ since: new Date("2026-11-09T11:30:00Z") });
	expect(searchOf({ before: "2026-11-10T11:30:00Z" })).toEqual({ before: new Date("2026-11-12T11:30:00Z") });
	// Two conditions of one kind cannot share a search object.
	expect(searchOf({ operator: "AND", conditions: [{ from: "a" }, { from: "b" }] })).toEqual({ not: { or: [{ not: { from: "a" } }, { not: { from: "b" } }] } });
	// IMAP cannot ask for files: everything is found, and the check on each mail decides.
	expect(searchOf({ operator: "AND", conditions: [{ hasAttachment: true }, { from: "a" }] })).toEqual({ from: "a" });
	expect(searchOf({ operator: "OR", conditions: [{ hasAttachment: true }, { from: "a" }] })).toEqual({ all: true });
	expect(asksFiles({ operator: "AND", conditions: [{ hasAttachment: true }, { from: "a" }] })).toBe(true);
	expect(asksFiles({ from: "a" })).toBe(false);
});

test("the check on a found mail cuts the search to exactly the filter", () => {
	const at = Date.parse("2026-11-10T11:00:00Z");
	expect(exact({ after: "2026-11-10T11:30:00Z" }, at, () => false)).toBe(false);
	expect(exact({ after: "2026-11-10T10:30:00Z" }, at, () => false)).toBe(true);
	expect(exact({ before: "2026-11-10T11:00:00Z" }, at, () => false)).toBe(false);
	expect(exact({ operator: "AND", conditions: [{ from: "a" }, { hasAttachment: true }] }, at, () => false)).toBe(false);
	expect(exact({ operator: "AND", conditions: [{ from: "a" }, { hasAttachment: false }] }, at, () => false)).toBe(true);
	expect(exact(true, at, () => false)).toBe(true);
});
