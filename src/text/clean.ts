// A mail's body as plain text an agent can read: no markup, and no text the sender hid from human eyes.
// Hidden text is the usual carrier of instructions aimed at an agent, so it never reaches one.
// What was taken out is told in `taken`, when one is given, for the activity record's counts (src/core/shield.ts).
import { convert, type DomNode, type FormatCallback } from "html-to-text";
import type { Taken } from "../core/shield.ts";
import { type Inherited, lookOf } from "./hidden.ts";
import { withoutInvisible } from "./invisible.ts";

/** Attributes that keep an element off the screen. What a `style` attribute hides: src/text/hidden.ts. */
const HIDDEN = ["[hidden]", '[aria-hidden="true"]'];
const DROPPED = ["script", "style", "head", "title", "template", "noscript", "svg", "img", "iframe", "object"];

const LINE_MAX = 300;
/**
 * A short field the sender wrote (a name, a subject, a file name) as one clean line. It goes to the agent outside the fence, so
 * it gets no line break to start a paragraph of its own with, and no room for a long text.
 */
export const lineOf = (text: string, taken?: Taken): string => withoutInvisible(text, taken).replace(/\s+/g, " ").trim().slice(0, LINE_MAX);

const tidy = (text: string, taken?: Taken): string =>
	withoutInvisible(text, taken)
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

const isTag = (node: DomNode): boolean => node.type === "tag";
const styleOf = (elem: DomNode): string => String(elem.attribs?.style ?? "");
const offScreen = (elem: DomNode): boolean => elem.attribs?.hidden !== undefined || elem.attribs?.["aria-hidden"] === "true" || lookOf(styleOf(elem)).gone;
/**
 * How deep the elements of a mail are read. A sender can nest HTML deeper than the call stack goes; what lies below this is left
 * out, never read past its hiding parent.
 */
export const NESTING_MAX = 500;
/** Nodes looked at for words in one hidden subtree. Past it the subtree counts as holding some: only a count rides on it. */
const HOLDS_TEXT_NODES_MAX = 10_000;

/** Whether a node holds words a reader would have seen, had it been shown. Walked with a stack, so no nesting is too deep for it. */
function holdsText(node: DomNode): boolean {
	const stack: DomNode[] = [node];
	for (let looked = 0; looked < HOLDS_TEXT_NODES_MAX; looked++) {
		const next = stack.pop();
		if (!next) return false;
		if (next.type === "text" && (next.data ?? "").trim() !== "") return true;
		for (const child of next.children ?? []) stack.push(child);
	}
	return true;
}

/** Called with each node left out for being hidden. */
type Dropped = (node: DomNode) => void;

/** Takes out the text an element's style leaves unseen: its own, and that of every child that does not set the style again. */
function unsee(elem: DomNode, hides: readonly Inherited[], dropped: Dropped, depth = 0): void {
	elem.children = elem.children.filter((child) => {
		if (!isTag(child)) {
			if (child.type === "text") dropped(child);
			return child.type !== "text";
		}
		const { shows } = lookOf(styleOf(child));
		const left = hides.filter((name) => !shows.includes(name));
		if (left.length === 0) return true;
		if (depth >= NESTING_MAX) {
			dropped(child);
			return false;
		}
		unsee(child, left, dropped, depth + 1);
		return child.children.length > 0;
	});
}

const TABLE_PARTS = ["thead", "tbody", "tfoot", "center", "tr", "td", "th"];
const CELLS = ["td", "th"];

/** The rows and cells of a table are read past the selectors, so what they hide is taken out before. */
function seenTable(elem: DomNode, dropped: Dropped, depth = 0): void {
	if (depth >= NESTING_MAX) {
		elem.children = [];
		return;
	}
	const parts = (node: DomNode): boolean => isTag(node) && TABLE_PARTS.includes(node.name ?? "");
	elem.children = elem.children.filter((child) => {
		const gone = parts(child) && offScreen(child);
		if (gone) dropped(child);
		return !gone;
	});
	for (const child of elem.children.filter(parts)) {
		const { hides } = lookOf(styleOf(child));
		if (hides.length > 0) unsee(child, hides, dropped);
		if (!CELLS.includes(child.name ?? "")) seenTable(child, dropped, depth + 1);
	}
}

/** The formatters of one conversion: each tells `dropped` what it leaves out. */
function formattersOf(dropped: Dropped): Record<string, FormatCallback> {
	/** An element with a style: left out when the style takes it off the screen, else read again as its tag is read without one. */
	const styled: FormatCallback = (elem, walk, builder) => {
		const look = lookOf(styleOf(elem));
		if (look.gone) return dropped(elem);
		if (look.hides.length > 0) unsee(elem, look.hides, dropped);
		delete elem.attribs.style;
		walk([elem], builder);
	};
	const shownTable: FormatCallback = (elem, walk, builder, options) => {
		seenTable(elem, dropped);
		builder.options.formatters.dataTable?.(elem, walk, builder, options);
	};
	const skipHidden: FormatCallback = (elem) => dropped(elem);
	return { styled, shownTable, skipHidden };
}

/** HTML as text: links keep their address, hidden elements and pictures are left out. */
export function textOfHtml(html: string, taken?: Taken): string {
	const dropped: Dropped = (node) => {
		if (taken && holdsText(node)) taken.add("hidden");
	};
	const text = convert(html, {
		wordwrap: false,
		limits: { maxDepth: NESTING_MAX, ellipsis: "" },
		// Leave U+200B for withoutInvisible() in tidy() so it is dropped without adding a space and counted in `taken`.
		whitespaceCharacters: " \t\r\n\f",
		formatters: formattersOf(dropped),
		selectors: [
			{ selector: "[style]", format: "styled" },
			...HIDDEN.map((selector) => ({ selector, format: "skipHidden" })),
			...DROPPED.map((selector) => ({ selector, format: "skip" })),
			{ selector: "a", options: { ignoreHref: false, hideLinkHrefIfSameAsText: true, linkBrackets: ["(", ")"] } },
			{ selector: "table", format: "shownTable" },
		],
	});
	return tidy(text, taken);
}

/** A mail part as text, by its media type. */
export const textOfPart = (value: string, type: string, taken?: Taken): string => (type.toLowerCase() === "text/html" ? textOfHtml(value, taken) : tidy(value, taken));
