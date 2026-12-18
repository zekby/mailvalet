// The addresses a header names: every mailbox entry, bracketed or bare, with quoted names and comments ignored.
import { expect, test } from "bun:test";
import { addressesIn } from "./headers.ts";

test("every entry counts: bare addresses beside bracketed ones, groups, and commas inside a quoted name", () => {
	expect(addressesIn(" a@x.example, Name <B@y.example>")).toEqual(["a@x.example", "b@y.example"]);
	expect(addressesIn(' "Doe, John" <j@x.example>, k@y.example (Kay, K)')).toEqual(["j@x.example", "k@y.example"]);
	expect(addressesIn(" Team: one@x.example, Two <two@y.example>;, three@z.example")).toEqual(["one@x.example", "two@y.example", "three@z.example"]);
	expect(addressesIn(" <<nested@x.example>>")).toEqual(["nested@x.example"]);
	expect(addressesIn(" not an address, <also not>")).toEqual([]);
});

test("a long hostile header is read in linear time", () => {
	const hostile = `${"<".repeat(50_000)}${"a@b ".repeat(50_000)}`;
	const started = performance.now();
	addressesIn(hostile);
	addressesIn(`${'"'.repeat(50_000)}${",".repeat(50_000)}`);
	expect(performance.now() - started).toBeLessThan(2000);
});
