// What an inline style does to an element's text on the screen. A mail hides words meant for an agent this way, so the style is
// read by a CSS Syntax 3 parser, as a mail client reads it: comments, strings, escapes and calc() resolved, colours read by CSS
// Color 4. Best effort: text in the colour of its ground, and an element a style sheet hides by its class, are not caught.
import { calcFromComponentValues } from "@csstools/css-calc";
import { color } from "@csstools/css-color-parser";
import {
	type ComponentValue,
	isFunctionNode,
	isSimpleBlockNode,
	isTokenNode,
	isWhiteSpaceOrCommentNode,
	parseListOfComponentValues,
} from "@csstools/css-parser-algorithms";
import { type CSSToken, isTokenColon, isTokenDelim, isTokenDimension, isTokenHash, isTokenIdent, isTokenNumber, isTokenPercentage, isTokenSemicolon, tokenize } from "@csstools/css-tokenizer";

/** Properties a child takes from its parent, and can set again for itself. */
export type Inherited = "font-size" | "color" | "visibility";

/**
 * `gone`: the element and everything in it is off the screen. `hides`: its text is unseen through these properties, down to a
 * child that sets them again. `shows`: the properties this style sets to something seen.
 */
export type Look = { gone: boolean; hides: Inherited[]; shows: Inherited[] };

/** `text`: the value written one way (lower case, escapes resolved, one space). `nodes`: the value as parsed. */
type Test = (text: string, nodes: ComponentValue[]) => boolean;
type Declaration = { name: string; text: string; nodes: ComponentValue[] };

const tokenText = (token: CSSToken): string => {
	if (isTokenIdent(token)) return token[4].value.toLowerCase();
	if (isTokenNumber(token)) return String(token[4].value);
	if (isTokenPercentage(token)) return `${token[4].value}%`;
	if (isTokenDimension(token)) return `${token[4].value}${token[4].unit.toLowerCase()}`;
	if (isTokenHash(token)) return `#${token[4].value.toLowerCase()}`;
	return token[1];
};

function textOf(nodes: ComponentValue[]): string {
	return nodes
		.map((node) => {
			if (isFunctionNode(node)) return `${node.getName().toLowerCase()}(${textOf(node.value)})`;
			if (isSimpleBlockNode(node)) return `${node.startToken[1]}${textOf(node.value)}${node.endToken[1]}`;
			if (isTokenNode(node)) return tokenText(node.value);
			return " ";
		})
		.join("")
		.replace(/\s+/g, " ")
		.trim();
}

const meaningful = (nodes: ComponentValue[]): ComponentValue[] => nodes.filter((node) => !isWhiteSpaceOrCommentNode(node));
const isIdent = (node: ComponentValue | undefined, word?: string): boolean =>
	isTokenNode(node) && isTokenIdent(node.value) && (word === undefined || node.value[4].value.toLowerCase() === word);

/** A value without its `!important`. */
function withoutImportant(nodes: ComponentValue[]): ComponentValue[] {
	const kept = meaningful(nodes);
	const bang = kept.at(-2);
	if (!isIdent(kept.at(-1), "important") || !isTokenNode(bang) || !isTokenDelim(bang.value) || bang.value[4].value !== "!") return nodes;
	return nodes.slice(0, nodes.indexOf(bang));
}

function declarationsOf(style: string): Declaration[] {
	const groups: ComponentValue[][] = [[]];
	for (const node of parseListOfComponentValues(tokenize({ css: style }))) {
		if (isTokenNode(node) && isTokenSemicolon(node.value)) groups.push([]);
		else groups.at(-1)?.push(node);
	}
	return groups.flatMap((group) => {
		const [name, colon] = meaningful(group);
		if (!isTokenNode(name) || !isTokenIdent(name.value) || !isTokenNode(colon) || !isTokenColon(colon.value)) return [];
		const raw = withoutImportant(group.slice(group.indexOf(colon) + 1));
		const nodes = calcFromComponentValues([raw])[0] ?? raw;
		return [{ name: name.value[4].value.toLowerCase(), text: textOf(nodes), nodes }];
	});
}

/** The number a value starts with; null for a word. */
function numberOf(value: string): number | null {
	const found = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/.exec(value);
	return found ? Number.parseFloat(found[0]) : null;
}

const isZero = (value: string): boolean => numberOf(value) === 0;
/** Far enough to one side to be off any screen. */
const FAR = -99;
const isFar = (value: string): boolean => (numberOf(value) ?? 0) <= FAR;
/** An opacity or alpha nobody reads text through. */
const FAINT = 0.05;
const PERCENT = 100;
const isFaint = (value: string): boolean => {
	const number = numberOf(value);
	return number !== null && (value.endsWith("%") ? number / PERCENT : number) <= FAINT;
};

/** A size nobody reads: zero, or a pixel. */
const TINY = /^(?:\d*\.)?\d+(?:px|pt)?$/;
const isTiny = (value: string): boolean => isZero(value) || (TINY.test(value) && (numberOf(value) ?? 0) <= 1);
/** A size of its own, not a share of the parent's: `1em` of nothing is nothing. */
const OWN_SIZE = /^(?:(?:\d*\.)?\d+(?:px|pt|rem|pc|in|cm|mm|vw|vh)|x{0,3}-?(?:small|large)|medium|initial)$/;

/** The alpha of a colour value; null for one that is no colour of its own (`currentcolor`, `inherit`, `var()`). `none` reads as 0. */
function alphaOf(nodes: ComponentValue[]): number | null {
	const [only, more] = meaningful(nodes);
	const data = only && !more ? color(only) : false;
	if (data === false || typeof data.alpha !== "number") return null;
	return Number.isNaN(data.alpha) ? 0 : data.alpha;
}

/** Properties that take the whole element off the screen, and the values that do it. */
const GONE: Record<string, Test> = {
	display: (value) => value === "none",
	opacity: isFaint,
	"max-height": isZero,
	"max-width": isZero,
	"mso-hide": (value) => value === "all",
	"content-visibility": (value) => value === "hidden",
	"text-indent": isFar,
	left: isFar,
	top: isFar,
	"margin-left": isFar,
	"margin-top": isFar,
	clip: (value) => /^rect\(\s*[\d.]/.test(value) && (value.match(/\d+\.?\d*/g) ?? []).every((one) => Number(one) <= 1),
	"clip-path": (value) => /^(?:inset\(\s*(?:50|100)%|circle\(\s*0)/.test(value),
	transform: (value) => /scale\(\s*0\s*[,)]/.test(value),
};

const HIDES: Record<Inherited, Test> = {
	"font-size": isTiny,
	color: (_value, nodes) => {
		const alpha = alphaOf(nodes);
		return alpha !== null && alpha <= FAINT;
	},
	visibility: (value) => value === "hidden" || value === "collapse",
};

const SHOWS: Record<Inherited, Test> = {
	"font-size": (value) => OWN_SIZE.test(value) && !isTiny(value),
	color: (_value, nodes) => (alphaOf(nodes) ?? 0) > FAINT,
	visibility: (value) => value === "visible",
};

const INHERITED = Object.keys(HIDES) as Inherited[];

/** What a `style` attribute does. A property written twice counts by its hiding value: `!important` may make that one win. */
export function lookOf(style: string): Look {
	const all = declarationsOf(style);
	const says = (name: string, test: Test): boolean => all.some((one) => one.name === name && test(one.text, one.nodes));
	const clipped = says("overflow", (value) => value.startsWith("hidden")) && (says("height", isZero) || says("width", isZero));
	const hides = INHERITED.filter((name) => says(name, HIDES[name]));
	return {
		gone: clipped || Object.entries(GONE).some(([name, test]) => says(name, test)),
		hides,
		shows: INHERITED.filter((name) => !hides.includes(name) && says(name, SHOWS[name])),
	};
}
