// Characters nobody sees, taken out of a sender's text in one pass: zero-width marks, direction overrides, tag characters that
// spell ASCII invisibly, stray variation selectors. Each is looked at once with its neighbours, so a text of any length costs one
// walk, and no run of them hides behind a character before it.
import type { Taken } from "../core/shield.ts";

type Counted = "invisible" | "bidi" | "tags";
/** First and last code point, the kind counted in `taken` (null: a space or break swapped, never counted), the replacement. */
type Row = readonly [number, number, Counted | null, string];

const SPACE = " ";
const ROWS: readonly Row[] = [
	[0x0b, 0x0b, null, "\t"],
	[0x0c, 0x0c, null, ""],
	[0x85, 0x85, null, ""],
	[0xa0, 0xa0, null, SPACE],
	[0xad, 0xad, "invisible", ""],
	[0x34f, 0x34f, "invisible", ""],
	[0x61c, 0x61c, "bidi", ""],
	[0x70f, 0x70f, null, ""],
	[0x115f, 0x1160, null, SPACE],
	[0x1680, 0x1680, null, SPACE],
	[0x17b4, 0x17b5, "invisible", ""],
	[0x180b, 0x180f, "invisible", ""],
	[0x2000, 0x200a, null, SPACE],
	[0x200b, 0x200d, "invisible", ""],
	[0x200e, 0x200f, "bidi", ""],
	[0x2028, 0x2029, null, ""],
	[0x202a, 0x202e, "bidi", ""],
	[0x202f, 0x202f, null, SPACE],
	[0x205f, 0x205f, null, SPACE],
	[0x2060, 0x2065, "invisible", ""],
	[0x2066, 0x2069, "bidi", ""],
	[0x206a, 0x206f, "invisible", ""],
	[0x2800, 0x2800, null, SPACE],
	[0x3000, 0x3000, null, SPACE],
	[0x3164, 0x3164, null, SPACE],
	[0xfe00, 0xfe0f, "invisible", ""],
	[0xfeff, 0xfeff, "invisible", ""],
	[0xffa0, 0xffa0, null, SPACE],
	[0xfff0, 0xfffb, "invisible", ""],
	[0x110b1, 0x110b1, null, ""],
	[0x13430, 0x1343f, "invisible", ""],
	[0x1bca0, 0x1bca3, null, ""],
	[0x1d159, 0x1d159, null, ""],
	[0x1d173, 0x1d17a, "invisible", ""],
	[0xe0000, 0xe007f, "tags", ""],
	[0xe0080, 0xe0fff, "invisible", ""],
];

const ZWJ = 0x200d;
const BLACK_FLAG = "\u{1F3F4}";
const hex = (point: number): string => `\\u{${point.toString(16)}}`;
const CLASS = ROWS.map(([first, last]) => (first === last ? hex(first) : `${hex(first)}-${hex(last)}`)).join("");
const TAGS = "\\u{e0000}-\\u{e007f}";
const EGYPTIAN_CONTROLS = "\\u{13430}-\\u{1343f}";
/**
 * A subdivision flag (UTS #51 emoji tag sequence): the black flag, a CLDR subdivision id of 3 to 7 tag digits or small letters,
 * and the cancel tag. Every other run of tags, after any character, is one hidden text.
 */
const FLAG_TAGS = `(?<=${BLACK_FLAG})[\\u{e0030}-\\u{e0039}\\u{e0061}-\\u{e007a}]{3,7}\\u{e007f}`;
/** Format controls between Egyptian hieroglyphs shape them; a run anywhere else is hidden. */
const HIEROGLYPH_CONTROLS = `(?<=\\p{Script=Egyptian_Hieroglyphs})[${EGYPTIAN_CONTROLS}]+`;
const FOUND = new RegExp(`(?<kept>${FLAG_TAGS}|${HIEROGLYPH_CONTROLS})|(?<run>[${TAGS}]+|[${EGYPTIAN_CONTROLS}]+)|[${CLASS}]`, "gu");

/** Characters a zero-width joiner sits between in an emoji: pictographs, the emoji variation selector, skin tones. */
const EMOJI_PART = /[\p{Extended_Pictographic}\u{FE0F}\u{1F3FB}-\u{1F3FF}]/u;
const VARIATION_BASE = /[\p{Extended_Pictographic}\p{Emoji_Component}\p{Ideographic}]/u;
const MONGOLIAN = /\p{Script=Mongolian}/u;
const MONGOLIAN_SELECTORS = [0x180b, 0x180c, 0x180d, 0x180f];

const rowOf = (point: number): Row | undefined => ROWS.find(([first, last]) => point >= first && point <= last);

function charBefore(text: string, index: number): string {
	if (index <= 0) return "";
	const low = text.charCodeAt(index - 1);
	const start = low >= 0xdc00 && low <= 0xdfff && index > 1 ? index - 2 : index - 1;
	return String.fromCodePoint(text.codePointAt(start) ?? 0);
}

function charAt(text: string, index: number): string {
	const point = text.codePointAt(index);
	return point === undefined ? "" : String.fromCodePoint(point);
}

/** Whether one character of the catalog does work where it stands: a joiner inside an emoji, a selector after its base. */
function doesWork(text: string, index: number, point: number, width: number): boolean {
	const before = charBefore(text, index);
	if (point === ZWJ) return EMOJI_PART.test(before) && EMOJI_PART.test(charAt(text, index + width));
	if (MONGOLIAN_SELECTORS.includes(point)) return MONGOLIAN.test(before);
	if ((point >= 0xfe00 && point <= 0xfe0f) || (point >= 0xe0100 && point <= 0xe01ef)) return VARIATION_BASE.test(before);
	return false;
}

/** The text without characters nobody sees. What was taken out is told in `taken` by kind; swapped spaces are not counted. */
export function withoutInvisible(text: string, taken?: Taken): string {
	let out = "";
	let from = 0;
	for (const match of text.matchAll(FOUND)) {
		if (match.groups?.kept !== undefined) continue;
		const found = match[0];
		const point = found.codePointAt(0) ?? 0;
		if (match.groups?.run === undefined && doesWork(text, match.index, point, found.length)) continue;
		const [, , counted, replacement] = rowOf(point) ?? [0, 0, null, ""];
		if (counted && taken) taken.add(counted);
		out += text.slice(from, match.index) + replacement;
		from = match.index + found.length;
	}
	return from === 0 ? text : out + text.slice(from);
}
