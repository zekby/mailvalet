// The HTML part of a mail an agent writes, from its Markdown. HTML the agent wrote itself is shown as text, and a picture becomes
// its address as text: a draft that loads a remote picture would tell the picture's host whatever the agent put in the address,
// the moment the person opens the draft.
import { Marked } from "marked";
import type { Taken } from "../core/shield.ts";
import { escapeHtml } from "./escape.ts";

const SAFE_LINK = /^(https?:|mailto:)/i;

/** A renderer of one draft: it tells `taken` when a picture became text. */
function markdownOf(taken: Taken | undefined): Marked {
	return new Marked({
		gfm: true,
		breaks: true,
		async: false,
		renderer: {
			html: ({ text }) => escapeHtml(text),
			link({ href, tokens }) {
				const text = this.parser.parseInline(tokens);
				return SAFE_LINK.test(href) ? `<a href="${escapeHtml(href)}">${text}</a>` : text;
			},
			image: ({ href, text }) => {
				taken?.add("picture");
				return escapeHtml(text ? `${text} (${href})` : href);
			},
		},
	});
}

export const htmlOfMarkdown = (text: string, taken?: Taken): string => markdownOf(taken).parse(text) as string;

/** Plain text as HTML that reads the same. */
export const htmlOfText = (text: string): string => escapeHtml(text).replace(/\n/g, "<br>\n");
