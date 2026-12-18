import { expect, test } from "bun:test";
import { isZone, lastDays } from "./days.ts";

test("a day starts at its own midnight in the person's time zone, across a clock change", () => {
	// Noon UTC on 2026-03-30: Berlin moved its clocks from UTC+1 to UTC+2 on 2026-03-29.
	const now = Date.UTC(2026, 2, 30, 12) / 1000;
	const days = lastDays(now, "Europe/Berlin", 3);
	expect(days.dates).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
	expect(days.starts).toEqual([Date.UTC(2026, 2, 27, 23), Date.UTC(2026, 2, 28, 23), Date.UTC(2026, 2, 29, 22)].map((ms) => ms / 1000));
	expect(days.first).toBe(days.starts[0] ?? -1);
	expect(days.today).toBe(days.starts[2] ?? -1);
});

test("only a time zone this runtime knows is taken", () => {
	expect(isZone("Europe/Istanbul")).toBe(true);
	expect(isZone("UTC")).toBe(true);
	expect(isZone("Mars/Olympus")).toBe(false);
});
