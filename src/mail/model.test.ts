import { expect, test } from "bun:test";
import { senderName } from "./model.ts";

test("a sender name is checked before trimming, without joining lines or keeping a prefix", () => {
	for (const mark of ["\r", "\n", "\t", "\u0000", "\u007f", "\u0085", "\u200b", "\u2028", "\u2029", "\u202e", "\ufeff", "\ud800"]) {
		expect(senderName(`Team${mark}note`)).toBeNull();
		expect(senderName(`Team${mark}`)).toBeNull();
	}
	for (const value of [null, undefined, false, 123, ["Team"], {}, "", "   ", "a".repeat(100_000)]) expect(senderName(value)).toBeNull();
	const limit = "📨".repeat(80);
	expect(senderName(limit)).toBe(limit);
	expect(senderName(`${limit} `)).toBeNull();
	expect(senderName("  Café, 東京  ")).toBe("Café, 東京");
});
