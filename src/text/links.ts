// The web links a mail holds, each once: what a link limit counts (src/grants/outreach.ts). A link is an http or https address,
// clickable or in the text, because mail apps make both clickable.
import { Parser } from "htmlparser2";
import type { MailFull } from "../mail/model.ts";

/** An address in a text, and what stands right after it up to a space. */
const URL_IN_TEXT = /(https?:\/\/[^\s<>"'`)\]]+)(?=([^\s<>]{0,2000}))/gi;
/** What ends a sentence or a Markdown emphasis, not an address: an agent's plain text is its Markdown. */
const AFTER = ".,;:!?*_~|";

/** An address in one spelling; null for one that is no web address. */
function webAddress(href: string): string | null {
	if (!URL.canParse(href.trim())) return null;
	const url = new URL(href.trim());
	return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
}

/** An address as a text writes it. Only its reader knows where it ends: at `link`, or further on, up to `longest`. */
type Written = { link: string; longest: string };

function inText(text: string): Written[] {
	return [...text.matchAll(URL_IN_TEXT)].flatMap(([, url = "", rest = ""]) => {
		let end = url.length;
		while (AFTER.includes(url.charAt(end - 1))) end--;
		const link = webAddress(url.slice(0, end));
		return link ? [{ link, longest: webAddress(url + rest) ?? link }] : [];
	});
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
	const repeats = ({ link, longest }: Written) => [...inside].some((known) => known.startsWith(link) && longest.startsWith(known));
	return new Set([...inside, ...written.filter((one) => !repeats(one)).map((one) => one.link)]).size;
}
