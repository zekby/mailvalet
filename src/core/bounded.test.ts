import { expect, test } from "bun:test";
import { jsonWithin, textUpTo, textWithin } from "./bounded.ts";

test("a body is read no further than its limit", async () => {
	// Six bytes: the limit counts bytes, not characters.
	expect(await textWithin(new Response("h\u00e9llo"), 6)).toBe("h\u00e9llo");
	expect(await textWithin(new Response("h\u00e9llo"), 5)).toBeNull();
	expect(await textWithin(new Response(null), 5)).toBe("");
	// One that never ends is let go at the limit.
	let pulled = 0;
	const endless = new ReadableStream<Uint8Array>({
		pull(controller) {
			pulled += 1;
			controller.enqueue(new Uint8Array(1000));
		},
	});
	expect(await textWithin(new Response(endless), 2500)).toBeNull();
	expect(pulled).toBeLessThan(10);
});

test("an answer that is too long or is no JSON is no answer", async () => {
	expect(await jsonWithin(new Response('{"a":1}'), 100)).toEqual({ a: 1 });
	expect(await jsonWithin(new Response("not json"), 100)).toBeNull();
	expect(await jsonWithin(new Response('{"a":1}'), 3)).toBeNull();
});

test("the first bytes of a body are read up to a count of bytes, not of characters", async () => {
	expect(await textUpTo(new Response("abc"), 10)).toBe("abc");
	expect(await textUpTo(new Response("\u00e9\u00e9\u00e9"), 4)).toBe("\u00e9\u00e9");
	const endless = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(new TextEncoder().encode("ab")) });
	expect(await textUpTo(new Response(endless), 5)).toBe("ababa");
});
