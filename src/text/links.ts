// The web links a mail holds, each once: what a link limit counts (src/grants/outreach.ts). A link is an http or https address,
// clickable or in the text, because mail apps make both clickable.
import { Parser } from "htmlparser2";
import { LinkifyIt } from "linkify-it";
import type { MailFull } from "../mail/model.ts";

/** Where an address may start: an `https:` anywhere, so also behind a Markdown mark, and a bare `www.` at the start of a word. */
const START = /https?:(?=\/\/)|(?<![\p{L}\p{N}@/.])www\.(?=[\p{L}\p{N}])/giu;
/** The longest address read in a text. */
const URL_MAX = 2000;
/** What may stand at the end of an address and not be of it: an agent's plain text is its Markdown. */
const MARKS = ".,;:!?*_~|`";
const finder = new LinkifyIt({ urlAuth: true });

/** The address a text starts with, from its `//` on, as mail apps end it; empty for none. */
const addressAt = (text: string): string => text.slice(0, finder.testSchemaAt(text, "https:", 0));

function withoutMarks(text: string): string {
	let end = text.length;
	while (end > 0 && MARKS.includes(text.charAt(end - 1))) end--;
	return text.slice(0, end);
}

/** An address in one spelling; null for one that is no web address. */
function webAddress(href: string): string | null {
	if (!URL.canParse(href.trim())) return null;
	const url = new URL(href.trim());
	return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

/** An address in a text as mail apps make it clickable (`link`), and the least and the most of the text that may be it. */
type Written = { link: string; shortest: string; longest: string };

function inText(text: string): Written[] {
	const found: Written[] = [];
	let end = 0;
	for (const { 0: head, index } of text.matchAll(START)) {
		// Inside the address before it.
		if (index < end) continue;
		const bare = !head.endsWith(":");
		const scheme = bare ? "http:" : head;
		const from = bare ? index : index + head.length;
		const rest = `${bare ? "//" : ""}${text.slice(from, from + URL_MAX)}`;
		const word = /^[^\s<>]*/.exec(rest)?.[0] ?? "";
		// The finder takes no mark right behind a host, and no host with an underscore: such an address still counts, whole.
		const url = addressAt(rest) || addressAt(withoutMarks(word)) || (bare ? "" : withoutMarks(word));
		const link = webAddress(scheme + url);
		if (!link) continue;
		end = from + url.length - (bare ? 2 : 0);
		found.push({ link, shortest: webAddress(scheme + withoutMarks(url)) ?? link, longest: webAddress(scheme + word) ?? link });
	}
	return found;
}

/** Where the links of an HTML part lead, and the addresses it writes outside a link. */
function inHtml(html: string): string[] {
	const found: string[] = [];
	let depth = 0;
	let plain = "";
	const parser = new Parser({
		onopentag(name, attribs) {
			if (name === "a") depth++;
			const address = name === "a" || name === "area" ? webAddress(attribs.href ?? "") : null;
			if (address) found.push(address);
		},
		ontext(text) {
			if (depth === 0) plain += text;
		},
		onclosetag(name) {
			if (name === "a") depth--;
			else plain += " ";
		},
	});
	parser.end(html);
	return [...found, ...inText(plain).map((one) => one.link)];
}

/** How many different web links a mail read with its HTML holds; null when the server cut its text, so they cannot all be counted. */
export function linksIn(mail: Pick<MailFull, "textBody" | "htmlBody" | "bodyValues">): number | null {
	const parts = [...new Map([...(mail.htmlBody ?? []), ...mail.textBody].flatMap((part) => (part.partId ? [[part.partId, part]] : []))).values()];
	const values = parts.flatMap((part) => {
		const value = mail.bodyValues[part.partId ?? ""];
		return value ? [{ ...value, html: part.type.toLowerCase() === "text/html" }] : [];
	});
	if (values.some((value) => value.isTruncated)) return null;
	const inside = new Set(values.filter((value) => value.html).flatMap((value) => inHtml(value.value)));
	const written = values.filter((value) => !value.html).flatMap((value) => inText(value.value));
	// The plain text repeats the HTML's links, and the HTML tells where each ends. Two addresses of the plain text are never one.
	const repeats = ({ shortest, longest }: Written) => inside.has(shortest) || [...inside].some((known) => known.startsWith(shortest) && longest.startsWith(known));
	return new Set([...inside, ...written.filter((one) => !repeats(one)).map((one) => one.link)]).size;
}
