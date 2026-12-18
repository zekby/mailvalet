// How a chat message reads. Text someone else chose (an agent's name, an address, a subject, a file name) passes lineOf, is
// escaped, and sits in <code>, so Telegram makes no link of it. A draft's text sits in <pre>, escaped.
import { InlineKeyboard } from "grammy/web";
import type { DraftView } from "../asks/drafts.ts";
import { DAY_SECONDS } from "../core/env.ts";
import { lineOf } from "../text/clean.ts";
import { escapeHtml } from "../text/escape.ts";
import { withoutInvisible } from "../text/invisible.ts";
import { BUTTON, SAY } from "./copy.ts";

/** A draft's text is read in the chat up to this; a longer one only in the panel. */
export const TELEGRAM_DRAFT_CHARS = 3000;
/** Telegram's limit for a message's text, as shown (tags and escapes left out). */
const MESSAGE_CHARS = 4096;
const HOUR_SECONDS = 3600;

/** What a message about a send names. */
export type AskFacts = { id: string; agent: string; mailbox: string; expiresAt: number };

export const code = (text: string): string => `<code>${escapeHtml(lineOf(text))}</code>`;
const pre = (text: string): string => `<pre>${escapeHtml(text)}</pre>`;
/** Words of ours, in bold. */
export const bold = (text: string): string => `<b>${escapeHtml(text)}</b>`;

/** How long a message is as the person sees it. */
const shownLength = (html: string): number => html.replace(/<[^>]+>/g, "").replace(/&(?:amp|lt|gt|quot|#39);/g, "x").length;

function until(expiresAt: number, now: number): string {
	const left = Math.max(0, expiresAt - now);
	if (left >= DAY_SECONDS) return `in ${Math.floor(left / DAY_SECONDS)} day${left >= 2 * DAY_SECONDS ? "s" : ""}`;
	const hours = Math.max(1, Math.floor(left / HOUR_SECONDS));
	return `in ${hours} hour${hours > 1 ? "s" : ""}`;
}

/** The send, without its draft. */
export const askSummary = (ask: AskFacts, now: number): string =>
	[bold("A send waits for your yes"), `${code(ask.agent)} wants to send a mail from ${code(ask.mailbox)}.`, `Expires ${until(ask.expiresAt, now)}.`].join("\n");

/** Under the summary: with Approve on, the draft can be shown; with it off, the person reads it in the panel. */
export const askButtons = (askId: string, approve: boolean, approvals: string): InlineKeyboard =>
	approve ? new InlineKeyboard().text(BUTTON.show, `show:${askId}`).text(BUTTON.decline, `no:${askId}`) : new InlineKeyboard().url(BUTTON.review, approvals).text(BUTTON.decline, `no:${askId}`);

export const shownButtons = (askId: string): InlineKeyboard => new InlineKeyboard().text(BUTTON.send, `yes:${askId}`).text(BUTTON.decline, `no:${askId}`).row().text(BUTTON.hide, `hide:${askId}`);

export const tooLongButtons = (askId: string, approvals: string): InlineKeyboard => new InlineKeyboard().url(BUTTON.review, approvals).text(BUTTON.decline, `no:${askId}`);

const listed = (label: string, values: string[]): string[] => (values.length === 0 ? [] : [`${label}: ${values.map(code).join(", ")}`]);
const truncated = (text: string): boolean => withoutInvisible(text).replace(/\s+/g, " ").trim().length > lineOf(text).length;

/**
 * The send with its whole draft, or null when the draft does not fit one message: nothing of a draft is left out of what the
 * person reads before a yes.
 */
export function draftView(ask: AskFacts, draft: DraftView, now: number): string | null {
	const headers = [ask.agent, ask.mailbox, draft.from, ...draft.to, ...draft.cc, ...draft.bcc, draft.subject, ...draft.files];
	if (draft.cut || draft.text.length > TELEGRAM_DRAFT_CHARS || headers.some(truncated)) return null;
	const lines = [
		askSummary(ask, now),
		"",
		`From: ${code(draft.from)}`,
		...(draft.to.length > 0 ? listed("To", draft.to) : ["To: nobody"]),
		...listed("Cc", draft.cc),
		...listed("Bcc", draft.bcc),
		`Subject: ${draft.subject ? code(draft.subject) : "none"}`,
		...listed("Files", draft.files),
		draft.text.trim() ? pre(draft.text) : "No text.",
	];
	const view = lines.join("\n");
	return shownLength(view) <= MESSAGE_CHARS ? view : null;
}

/** The send's summary and why its draft is not shown here. */
export const tooLongView = (ask: AskFacts, now: number): string => `${askSummary(ask, now)}\n\n${escapeHtml(SAY.tooLong)}`;

/** How the send ended, without anything of its draft. `reason`: Mailvalet's own words. */
export function endedView(ended: string, ask: AskFacts | null, reason: string | null): string {
	const lines = [bold(ended)];
	if (ask) lines.push(`${code(ask.agent)}, from ${code(ask.mailbox)}.`);
	if (reason) lines.push(escapeHtml(lineOf(reason)));
	return lines.join("\n");
}
