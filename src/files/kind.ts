// Which reader opens an attached file, and how many of its bytes it takes. A file no reader opens goes out as a download link.

export type Reader = "text" | "page" | "pdf" | "image" | "invite";

const TEXT_TYPES = /^(text\/(plain|csv|markdown|x-vcard|vcard|tab-separated-values)|application\/(json|xml|x-ndjson|yaml))$/;
/** A page comes back as the text a reader sees of it, as a mail's own HTML does: a link to it is no use to an agent that cannot open links. */
const PAGE_TYPES = /^(text\/html|application\/xhtml\+xml)$/;
const PDF_TYPES = /^application\/(pdf|x-pdf)$/;
const IMAGE_TYPES = /^image\/(png|jpeg|jpg|pjpeg|gif|webp)$/;
const INVITE_TYPES = /^(text\/calendar|application\/ics)$/;
/** Types that say nothing of the file: its name's extension does. */
const UNSAID_TYPES = /^(application\/octet-stream|binary\/octet-stream|application\/unknown)?$/;

const BY_EXTENSION: Record<string, Reader> = {
	txt: "text",
	csv: "text",
	tsv: "text",
	md: "text",
	json: "text",
	xml: "text",
	yaml: "text",
	yml: "text",
	vcf: "text",
	html: "page",
	htm: "page",
	pdf: "pdf",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	ics: "invite",
};

const TEXT_BYTES_MAX = 1_000_000;
const PDF_BYTES_MAX = 10_000_000;
/** Raw bytes; as base64 in the answer they grow by a third. */
const IMAGE_BYTES_MAX = 3_000_000;

/** The most bytes each reader takes in: a larger file stays a link, and the mail server is asked for no more. */
export const READER_BYTES: Record<Reader, number> = { text: TEXT_BYTES_MAX, page: TEXT_BYTES_MAX, pdf: PDF_BYTES_MAX, image: IMAGE_BYTES_MAX, invite: TEXT_BYTES_MAX };

const bare = (type: string): string => (type.split(";")[0] ?? "").trim().toLowerCase();
const extensionOf = (name: string): string => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "").toLowerCase();

/** By the declared type; by the name's extension only when the type says nothing. What a reader takes is checked again on the bytes. */
export function readerOf(type: string, name: string): Reader | null {
	const declared = bare(type);
	if (TEXT_TYPES.test(declared)) return "text";
	if (PAGE_TYPES.test(declared)) return "page";
	if (PDF_TYPES.test(declared)) return "pdf";
	if (IMAGE_TYPES.test(declared)) return "image";
	if (INVITE_TYPES.test(declared)) return "invite";
	if (UNSAID_TYPES.test(declared)) return BY_EXTENSION[extensionOf(name)] ?? null;
	return null;
}
