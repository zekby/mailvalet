import { expect, test } from "bun:test";
import { linksIn } from "./links.ts";
import { htmlOfMarkdown } from "./markdown.ts";

const PART = { blobId: "b", name: null, size: 1 };
function mail(text: string, html?: string, isTruncated = false) {
	const bodyValues: Record<string, { value: string; isTruncated: boolean }> = { t: { value: text, isTruncated } };
	if (html !== undefined) bodyValues.h = { value: html, isTruncated: false };
	return { textBody: [{ ...PART, partId: "t", type: "text/plain" }], htmlBody: html === undefined ? [] : [{ ...PART, partId: "h", type: "text/html" }], bodyValues };
}
/** The two parts a draft of this Markdown has. */
const written = (body: string) => linksIn(mail(body, htmlOfMarkdown(body)));

test("a link counts once, however often and however it is written", () => {
	expect(written("Hello, no link. Write to ada@there.example.")).toBe(0);
	expect(written("See https://a.example/x. And [again](https://a.example/x), <https://a.example/x>.")).toBe(1);
	expect(written("[One](https://a.example/?a=1&b=2) and https://b.example, then www.c.example")).toBe(3);
	expect(written("https://en.example/wiki/Name_(place)")).toBe(1);
	expect(written("**https://a.example/x** and _https://a.example/x_, `https://a.example/x`")).toBe(1);
	expect(written("HTTPS://A.example/ and https://a.example")).toBe(1);
	expect(written("[One](https://a.example/x_) and (https://a.example/a_(b)_c)")).toBe(2);
});

test("an address that is not clickable in the draft counts too", () => {
	expect(written("`https://a.example/code` and ![x](https://b.example/p.png) and <a href=\"https://c.example\">c</a>")).toBe(3);
	// A reference no one sees in the HTML is still in the plain text.
	expect(written("Hi\n\n[ref]: https://a.example/hidden")).toBe(1);
	expect(linksIn(mail("> https://a.example/q\n\nhttp://b.example"))).toBe(2);
});

test("an address that starts like another is another, in any order", () => {
	for (const text of ["https://a.example/path https://a.example/", "https://a.example/ https://a.example/path"]) {
		expect(linksIn(mail(text))).toBe(2);
		expect(linksIn(mail(text, '<a href="https://a.example/path">a</a>'))).toBe(2);
		expect(written(text)).toBe(2);
	}
});

test("a mail the server cut has no count", () => {
	expect(linksIn(mail("https://a.example", undefined, true))).toBeNull();
});
