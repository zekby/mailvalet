// The mail an agent inbox sends, built once from the draft as it is now, whatever carries it (README.md): its text, HTML and files
// whole, the answered mail's ids, from the inbox's own address. A body the server cut, or files past FORWARD_BYTES_MAX, are not sent.
import { streamWithin } from "../../core/bounded.ts";
import { addressesOf, type MailFull, type Part } from "../../mail/model.ts";
import { FORWARD_BYTES_MAX, type MailServer, MailServerError } from "../../mail/server.ts";

export type OutFile = { filename: string; type: string; content: Uint8Array };
/** One mail to send, in no carrier's shape. `bcc` is for the envelope only: no carrier writes it into a header. */
export type Outbound = {
	from: string;
	to: string[];
	cc: string[];
	bcc: string[];
	subject: string;
	text: string | null;
	html: string | null;
	headers: Record<string, string>;
	files: OutFile[];
};

/**
 * One way out. Sends the mail and gives the recipients the server would not take, or throws a MailServerError: `unreachable` when
 * whether the mail left is not known, any other fault when it did not leave.
 */
export type Transport = { send: (message: Outbound) => Promise<string[]> };

export const gone = (): MailServerError => new MailServerError("method", "The mail server has no such mail.", "notFound");
const tooLarge = (): MailServerError => new MailServerError("method", "The draft's files are larger than an agent inbox sends.", "tooLarge");
const cut = (): MailServerError => new MailServerError("method", "The draft's text is longer than an agent inbox sends.", "tooLarge");
export const tooMany = (max: number): MailServerError =>
	new MailServerError("method", `A mail from this address goes to ${max === 1 ? "one recipient" : `at most ${max} recipients`}.`, "tooManyRecipients");

/** The draft's own body of one type, whole: a body the server cut would send half a mail. */
function bodyOf(mail: MailFull, parts: readonly Part[] | undefined, type: string): string {
	const values = (parts ?? []).flatMap((part) => (part.partId && part.type === type ? [mail.bodyValues[part.partId]] : []));
	if (values.some((value) => value?.isTruncated)) throw cut();
	return values
		.map((value) => value?.value ?? "")
		.filter(Boolean)
		.join("\n\n");
}

async function filesOf(server: MailServer, mail: MailFull): Promise<OutFile[]> {
	const files: OutFile[] = [];
	let bytes = 0;
	for (const [index, file] of mail.attachments.entries()) {
		const filename = file.name ?? `file ${index + 1}`;
		const content = await streamWithin((await server.download(file.blobId, filename, file.type)).body, FORWARD_BYTES_MAX - bytes, file.size);
		if (!content) throw tooLarge();
		bytes += content.byteLength;
		files.push({ filename, type: file.type, content });
	}
	return files;
}

const idList = (ids: readonly string[] | null | undefined): string => (ids ?? []).map((id) => `<${id}>`).join(" ");

/** Everyone the draft goes to, each once. */
export const recipientsOf = (mail: MailFull): number => new Set(addressesOf(mail.to, mail.cc, mail.bcc)).size;

/** The draft as one mail from `address`, files read in. */
export async function outboundOf(server: MailServer, address: string, mail: MailFull): Promise<Outbound> {
	const text = bodyOf(mail, mail.textBody, "text/plain");
	const html = bodyOf(mail, mail.htmlBody, "text/html");
	const answered = idList(mail.inReplyTo ?? (mail.references?.length ? [mail.references.at(-1) as string] : null));
	const references = idList(mail.references);
	return {
		from: address,
		to: addressesOf(mail.to),
		cc: addressesOf(mail.cc),
		bcc: addressesOf(mail.bcc),
		subject: mail.subject ?? "",
		text: text || null,
		html: html || null,
		headers: { ...(answered ? { "In-Reply-To": answered } : {}), ...(references ? { References: references } : {}) },
		files: await filesOf(server, mail),
	};
}
