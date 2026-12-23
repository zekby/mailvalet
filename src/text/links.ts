// The web links a mail holds, each once: what a link limit counts (src/grants/outreach.ts). A link is an http or https address,
// clickable or in the text, because mail apps make both clickable.
import { Parser } from "htmlparser2";
import type { MailFull } from "../mail/model.ts";

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`)\]]+/gi;
/** What ends a sentence or a Markdown emphasis, not an address: an agent's plain text is its Markdown. */
const AFTER = /[.,;:!?*_~|]+$/;

/** An address in one spelling; null for one that is no web address. */
function webAddress(href: string): string | null {
	if (!URL.canParse(href.trim())) return null;
	const url = new URL(href.trim());
	return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

const inText = (text: string): string[] => [...text.matchAll(URL_IN_TEXT)].flatMap((match) => webAddress(match[0].replace(AFTER, "")) ?? []);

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
	return [...found, ...inText(plain)];
}

/** How many different web links a mail read with its HTML holds; null when the server cut its text, so they cannot all be counted. */
export function linksIn(mail: Pick<MailFull, "textBody" | "htmlBody" | "bodyValues">): number | null {
	const parts = [...new Map([...(mail.htmlBody ?? []), ...mail.textBody].flatMap((part) => (part.partId ? [[part.partId, part]] : []))).values()];
	const values = parts.flatMap((part) => {
		const value = mail.bodyValues[part.partId ?? ""];
		return value ? [{ ...value, html: part.type.toLowerCase() === "text/html" }] : [];
	});
	if (values.some((value) => value.isTruncated)) return null;
	const links = new Set(values.filter((value) => value.html).flatMap((value) => inHtml(value.value)));
	// The plain text repeats the HTML's links, where a bracket or a quote may end one early: only what starts no known link is new.
	for (const link of values.filter((value) => !value.html).flatMap((value) => inText(value.value))) if (![...links].some((known) => known.startsWith(link))) links.add(link);
	return links.size;
}
