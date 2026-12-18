import { expect, test } from "bun:test";
import { textOfHtml } from "./clean.ts";
import { lookOf } from "./hidden.ts";

test("a style hides text however it is written", () => {
	const hidden = [
		"DISPLAY : NONE",
		"display:/* x */none",
		"d\\69splay:n\\6fne",
		"display&#58;none",
		"display:none !important;display:block",
		"visibility:\thidden",
		"position:absolute;left:-9999px",
		"text-indent:-9999px",
		"height:0;overflow:hidden",
		"color:rgba(0,0,0,0)",
		"clip:rect(0,0,0,0)",
		"font-size:1px",
	];
	const text = textOfHtml(`<p>Seen</p>${hidden.map((style, n) => `<div style="${style}">hidden ${n}</div>`).join("")}
		<p style="opacity:0.9">soft</p><p style="font-size:0.9em">small</p><p style="color:rgb(255,255,0)">yellow</p>`);
	expect(text).toBe("Seen\n\nsoft\n\nsmall\n\nyellow");
});

test("a style read as a CSS parser reads it: a comment inside a string hides no declaration", () => {
	expect(lookOf(`font-family: "/*"; display: none; font-family: "*/"`).gone).toBe(true);
	expect(lookOf(`content: ";display:none"`).gone).toBe(false);
	expect(lookOf("opacity: calc(0)").gone).toBe(true);
	expect(lookOf("opacity: 2%").gone).toBe(true);
	expect(lookOf("font-size: calc(0px + 0px)").hides).toEqual(["font-size"]);
});

test("a colour of CSS Color 4 with no alpha hides its text, and a colour of its own shows it again", () => {
	for (const value of ["#0000", "rgb(0 0 0 / 0%)", "rgb(0 0 0 / none)", "oklch(0.5 0.1 20 / 0)", "color(srgb 1 0 0 / 0)", "hwb(0 0% 0% / 0)", "color-mix(in srgb, red 0%, transparent)", "rgb(from red r g b / 0)", "TRANSPARENT"]) {
		expect(lookOf(`color: ${value}`).hides).toEqual(["color"]);
	}
	expect(lookOf("color: oklch(0.5 0.1 20)").shows).toEqual(["color"]);
	for (const value of ["currentcolor", "inherit", "var(--x)"]) expect(lookOf(`color: ${value}`)).toEqual({ gone: false, hides: [], shows: [] });
});
