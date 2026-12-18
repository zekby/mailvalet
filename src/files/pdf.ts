// The text of a PDF, a few pages at a time, with PDF.js (the serverless build in `unpdf`). Only text is read: no picture is
// decoded, no embedded file opened, nothing fetched from another site, no font or character map.
import type { Taken } from "../core/shield.ts";
import { textOfPart } from "../text/clean.ts";
import type { Place } from "./offset.ts";

/** Pages with text read in one call, pages opened in one call with or without text, and the last page read at all. */
const PAGES_PER_CALL = 20;
const PAGES_OPENED_PER_CALL = 100;
export const PAGES_READ_MAX = 1_000;
/**
 * Wall time one call spends reading, checked between pages. Workers move `Date.now()` only on I/O, so there the CPU limit is
 * what stops a heavy PDF; on the standalone server this does.
 */
const READ_MS = 8_000;
const MAGIC = "%PDF-";
const MAGIC_WITHIN = 1_024;
/** The largest picture PDF.js would decode; text needs none. */
const IMAGE_PIXELS_MAX = 1_000_000;

export type PdfFailure = "not_pdf" | "password" | "broken" | "scan" | "slow" | "no_page";
/** `next`: where the text goes on, null at its end or at `PAGES_READ_MAX`. `text` is empty when no page this call opened holds any. */
export type PdfText = { text: string; pages: number; next: Place | null };

const hasMagic = (bytes: Uint8Array): boolean => new TextDecoder("latin1").decode(bytes.subarray(0, MAGIC_WITHIN)).includes(MAGIC);

/**
 * Text from `from` on, at most `charsMax` characters; each page with text starts with a `[page N]` line. "scan": read from the
 * first page to the end and no page holds text. A call that stops before the end always tells where to go on, text or none.
 * `taken`: what cleaning took out of the pages read.
 */
export async function pdfText(bytes: Uint8Array, from: Place, charsMax: number, taken?: Taken): Promise<PdfText | PdfFailure> {
	if (!hasMagic(bytes)) return "not_pdf";
	const until = Date.now() + READ_MS;
	const { extractText, getDocumentProxy } = await import("unpdf");
	// PDF.js takes the buffer it is given and detaches it; a copy keeps the caller's bytes readable.
	const pdf = await getDocumentProxy(bytes.slice(), {
		// PDF.js warnings would land in the logs and can quote the file.
		verbosity: 0,
		useSystemFonts: false,
		useWorkerFetch: false,
		useWasm: false,
		disableFontFace: true,
		maxImageSize: IMAGE_PIXELS_MAX,
		stopAtErrors: false,
	}).catch((error: unknown) => (error instanceof Error && error.name === "PasswordException" ? "password" : "broken") as PdfFailure);
	if (typeof pdf === "string") return pdf;
	try {
		const pages = pdf.numPages;
		const first = Math.max(1, from.unit);
		const end = Math.min(pages, PAGES_READ_MAX);
		if (first > end) return "no_page";
		const fromStart = first === 1 && from.chars === 0;
		let text = "";
		let read = 0;
		const goOn = (page: number): PdfText => ({ text, pages, next: { unit: page, chars: 0 } });
		for (let page = first; page <= end; page++) {
			if (read >= PAGES_PER_CALL || page - first >= PAGES_OPENED_PER_CALL) return goOn(page);
			if (Date.now() > until) return page > first ? goOn(page) : "slow";
			const [raw = ""] = (await extractText(pdf, { pages: [page] })).text;
			const words = textOfPart(raw, "text/plain", taken);
			const skip = page === first ? from.chars : 0;
			if (skip > 0 && skip >= words.length) return "no_page";
			if (!words) continue;
			const label = `${text ? "\n" : ""}[page ${page}]\n`;
			const left = charsMax - text.length - label.length;
			if (left <= 0 && text) return { text, pages, next: { unit: page, chars: skip } };
			const part = words.slice(skip, skip + Math.max(left, 0));
			text += label + part;
			read += 1;
			if (skip + part.length < words.length) return { text, pages, next: { unit: page, chars: skip + part.length } };
		}
		return !text && fromStart ? "scan" : { text, pages, next: null };
	} catch {
		return "broken";
	} finally {
		await pdf.loadingTask.destroy();
	}
}
