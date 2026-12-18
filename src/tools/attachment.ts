// get_attachment: one attached file of a mail the agent can read. Text, HTML and PDF come back as text, a picture as an image, an
// invite as events; any other file as a link that ends soon. A file a reader cannot open is a link too, with a note why.
import * as z from "zod";
import { bytesWithin } from "../core/bounded.ts";
import { iso } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import type { Taken } from "../core/shield.ts";
import { imageOf } from "../files/image.ts";
import { inviteOf } from "../files/invite.ts";
import { READER_BYTES, type Reader, readerOf } from "../files/kind.ts";
import { offsetOf, openedOf, type Place } from "../files/offset.ts";
import { PAGES_READ_MAX, pdfText } from "../files/pdf.ts";
import { FILE_BYTES_MAX, fileLink, LINK_MINUTES } from "../mail/files.ts";
import type { Part } from "../mail/model.ts";
import { MailServerError, type MailServer, TOO_LARGE } from "../mail/server.ts";
import { textOfHtml } from "../text/clean.ts";
import { type Fence, fenceNote, imageNote, inviteNote, newFence } from "../text/fence.ts";
import { withoutInvisible } from "../text/invisible.ts";
import { boxTool, Limit, MAIL, NO_MAIL, Told } from "./kit.ts";
import { ATTENDEE_STATES, EVENT_STATES, FILE_KINDS, INVITE_METHODS } from "./states.ts";
import { fileNames, hiddenWhy, needsHeaders, withheld } from "./view.ts";

const CHARS_MAX = 50_000;
const BAD_OFFSET = "That `offset` is not a `next_offset` of this file. Call again without it.";
const PDF_OFF = "This copy of Mailvalet gives PDFs as links.";
const UNREAD = "Mailvalet could not read this file.";
const PDF_BLANK_ON = "No page read here holds text. Call again with `next_offset` for the pages after them.";
const PDF_BLANK_END = "No page from this offset to the end holds text.";
const PDF_NOTES = { not_pdf: "This file is no PDF.", password: "This PDF needs a password.", broken: "Mailvalet could not read this PDF.", scan: "This PDF holds no text: it is a scan.", slow: "This PDF takes too long to read." };
const IMAGE_NOTES = { unknown: "Mailvalet shows PNG, JPEG, GIF and WebP pictures.", too_large: "This picture is too large to show.", moving: "This picture moves; Mailvalet shows still pictures." };

const EVENT = z.strictObject({
	summary: z.string().optional(),
	start_at: z.string().optional(),
	end_at: z.string().optional(),
	all_day: z.boolean().optional(),
	timezone: z.string().optional(),
	end_timezone: z.string().optional(),
	location: z.string().optional(),
	organizer: z.string().optional(),
	attendees: z.array(z.strictObject({ address: z.string(), state: z.enum(ATTENDEE_STATES) })),
	attendees_more: z.number().optional(),
	repeats: z.string().optional(),
	state: z.enum(EVENT_STATES).optional(),
	description: z.string().optional(),
	description_more: z.number().optional(),
});

type File = Pick<Part, "blobId" | "type" | "size" | "charset">;
type Base = { file: string; type: string; bytes: number };
/** `taken`: what was cleaned out of the file's text, for the shield; never in an answer. */
type Read = { base: Base; reader: Reader; bytes: Uint8Array; charset: string; place: Place; taken: Taken };

/** The file's bytes up to `max`; null for a longer file. */
async function bytesOf(server: MailServer, file: File, name: string, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
	try {
		return await bytesWithin(await server.download(file.blobId, name, file.type, max), max);
	} catch (error) {
		if (error instanceof MailServerError && error.type === TOO_LARGE) return null;
		throw error;
	}
}

const CHARSET = /;\s*charset\s*=\s*"?([^";\s]+)/i;

/**
 * The charset the mail server read from the part's Content-Type, else one written into `type`, else UTF-8. US-ASCII is read
 * as UTF-8: JMAP names it for a text part that declares none (RFC 8621, 4.1.4), and ASCII bytes read the same either way.
 */
function charsetOf(file: File): string {
	const named = file.charset ?? CHARSET.exec(file.type)?.[1] ?? "utf-8";
	return named.toLowerCase() === "us-ascii" ? "utf-8" : named;
}

/** The bytes in `charset`; UTF-8 when the runtime does not decode it. */
function decoded(bytes: Uint8Array, charset: string): string {
	try {
		return new TextDecoder(charset).decode(bytes);
	} catch {
		return new TextDecoder().decode(bytes);
	}
}

function asText({ base, reader, bytes, charset, place, taken }: Read, fence: Fence) {
	const raw = decoded(bytes, charset);
	const text = reader === "page" ? textOfHtml(raw, taken) : withoutInvisible(raw, taken);
	if (place.chars > 0 && place.chars >= text.length) throw new Limit(BAD_OFFSET);
	const part = text.slice(place.chars, place.chars + CHARS_MAX);
	const next = place.chars + part.length < text.length ? { next_offset: offsetOf("text", { unit: 0, chars: place.chars + part.length }) } : {};
	return { ...base, kind: "text" as const, text: fence.wrap(part), ...next, note: fenceNote(fence.mark) };
}

async function asPdf({ base, bytes, place, taken }: Read, fence: Fence) {
	const read = await pdfText(bytes, place, CHARS_MAX, taken);
	if (read === "no_page") throw new Limit(BAD_OFFSET);
	if (typeof read === "string") return PDF_NOTES[read];
	const cut = read.next === null && read.pages > PAGES_READ_MAX ? ` Pages past ${PAGES_READ_MAX} are not read.` : "";
	const next = read.next ? { next_offset: offsetOf("pdf", read.next) } : {};
	if (!read.text) return { ...base, kind: "text" as const, pages: read.pages, ...next, note: (read.next ? PDF_BLANK_ON : PDF_BLANK_END) + cut };
	return { ...base, kind: "text" as const, text: fence.wrap(read.text), pages: read.pages, ...next, note: fenceNote(fence.mark) + cut };
}

async function asInvite(read: Read, fence: Fence) {
	const invite = await inviteOf(decoded(read.bytes, read.charset), read.place.unit, fence, CHARS_MAX, read.taken);
	if (!invite) {
		if (read.place.unit > 0 || read.place.chars > 0) throw new Limit(BAD_OFFSET);
		// No event: read as text, and its `next_offset` goes on as text (`src/files/offset.ts`).
		return asText(read, fence);
	}
	const next = invite.next === null ? {} : { next_offset: offsetOf("invite", { unit: invite.next, chars: 0 }) };
	return { ...read.base, kind: "invite" as const, ...(invite.method ? { method: invite.method } : {}), events: invite.events, ...next, note: inviteNote(fence.mark) };
}

export const getAttachment = boxTool({
	name: "get_attachment",
	title: "Get attachment",
	description: "One attached file of a mail: text, HTML and PDF as text, a picture as an image, an invite as events, any other file as a download link.",
	need: "read",
	access: "read",
	destructive: false,
	openWorld: false,
	input: {
		mail: MAIL.describe("A `mail` id from search_mail"),
		file: z.string().max(300).describe("Its name in read_mail's list, or its number there, from 1"),
		offset: z.string().max(64).optional().describe("`next_offset` of the answer before"),
		link: z.boolean().optional().describe("A download link instead of the content"),
	},
	output: {
		file: z.string(),
		type: z.string(),
		bytes: z.number(),
		kind: z.enum(FILE_KINDS),
		text: z.string().optional(),
		pages: z.number().optional(),
		method: z.enum(INVITE_METHODS).optional(),
		events: z.array(EVENT).optional(),
		next_offset: z.string().optional(),
		download_url: z.string().optional(),
		expires_at: z.string().optional(),
		note: z.string().optional(),
	},
	run: async ({ env, caller, box, server, now, shield }, args) => {
		const mail = await server.shape();
		const [whole] = await server.fulls([args.mail], needsHeaders(box.rules));
		if (!whole) throw new Limit(NO_MAIL);
		const why = hiddenWhy(box.rules, whole, mail.folders, now, env.MAIL_FROM);
		withheld(shield, why, whole.id);
		if (why !== null) throw new Limit(NO_MAIL, null, "mail");
		const taken: Taken = new Set();
		const names = fileNames(whole, taken);
		shield.addTaken(taken, whole.id);
		const at = names.indexOf(args.file) >= 0 ? names.indexOf(args.file) : /^\d+$/.test(args.file) ? Number(args.file) - 1 : -1;
		const file = whole.attachments[at];
		if (!file) throw names.length > 0 ? new Limit("No such file in this mail.", `Its files: ${names.join(", ")}.`) : new Limit("This mail has no attached file.");
		const name = names[at] ?? "file";
		if (file.size > FILE_BYTES_MAX) throw new Limit(`This file is ${file.size} bytes; Mailvalet gives files up to ${FILE_BYTES_MAX}.`);
		const base: Base = { file: name, type: file.type, bytes: file.size };
		const detail = { mails: [whole.id], count: 1 };
		const linkOf = async () => ({ download_url: await fileLink(env, caller, box, { mailId: whole.id, blobId: file.blobId, name, type: file.type }, now), expires_at: iso(now + LINK_MINUTES * 60) ?? "" });
		const asLink = async (note?: string) => new Told({ ...base, kind: "link" as const, ...(await linkOf()), ...(note ? { note } : {}) }, detail);

		const reader = args.link ? null : readerOf(file.type, name);
		if (!reader) return asLink();
		if (reader === "pdf" && env.PDF_TEXT === "off") return asLink(PDF_OFF);
		const opened = openedOf(reader, args.offset);
		if (!opened) throw new Limit(BAD_OFFSET);
		const max = READER_BYTES[reader];
		const tooLarge = `This file is over ${max} bytes, the most Mailvalet reads of it here.`;
		if (file.size > max) return asLink(tooLarge);
		const bytes = await bytesOf(server, file, name, max);
		if (!bytes) return asLink(tooLarge);
		const read: Read = { base, reader, bytes, charset: charsetOf(file), place: opened.place, taken };
		const fence = newFence();
		try {
			if (reader === "image") {
				const picture = await imageOf(bytes);
				if (typeof picture === "string") return asLink(IMAGE_NOTES[picture]);
				return new Told({ ...base, kind: "image" as const, ...(await linkOf()), note: imageNote }, detail, "done", null, [{ type: "image", data: picture.data, mimeType: picture.mimeType }]);
			}
			const answer = opened.form === "pdf" ? await asPdf(read, fence) : opened.form === "invite" ? await asInvite(read, fence) : asText(read, fence);
			return typeof answer === "string" ? asLink(answer) : new Told(answer, detail);
		} catch (error) {
			if (error instanceof Limit) throw error;
			logFailure("file_unread", error, { tool: "get_attachment" });
			return asLink(UNREAD);
		} finally {
			shield.addTaken(taken, whole.id);
		}
	},
});
