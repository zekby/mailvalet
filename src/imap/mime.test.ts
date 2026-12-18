import { expect, test } from "bun:test";
import type { MessageStructureObject } from "imapflow";
import type { MailServerError } from "../mail/server.ts";
import { faultOf } from "./fault.ts";
import { decoded, hasFiles, headersOf, messageIds, partsOf, previewOf, withoutBcc } from "./mime.ts";

test("a header block keeps its order and unfolds", () => {
	const block = Buffer.from("Received: from a\r\n by b\r\nAuthentication-Results: mx.example.com;\r\n\tdmarc=pass header.from=x.example\r\nSubject: Hi: there\r\n\r\n");
	expect(headersOf(block)).toEqual([
		{ name: "Received", value: " from a by b" },
		{ name: "Authentication-Results", value: " mx.example.com; dmarc=pass header.from=x.example" },
		{ name: "Subject", value: " Hi: there" },
	]);
	expect(messageIds(" <a@x> <b@y>\r\n <c@z>")).toEqual(["a@x", "b@y", "c@z"]);
	expect(messageIds(undefined)).toBeNull();
});

const node = (type: string, part: string, extra: Partial<MessageStructureObject> = {}): MessageStructureObject => ({ type, part, size: 400, ...extra });

test("the text of a mail is its plain part, and every other part with content is a file", () => {
	const structure = node("multipart/mixed", "", {
		childNodes: [
			node("multipart/alternative", "1", { childNodes: [node("text/plain", "1.1", { parameters: { charset: "utf-8" } }), node("text/html", "1.2")] }),
			node("application/pdf", "2", { encoding: "base64", disposition: "attachment", dispositionParameters: { filename: "bill.pdf" } }),
			node("image/png", "3", { disposition: "inline", parameters: { name: "logo.png" } }),
			node("text/plain", "4", { disposition: "attachment", dispositionParameters: { filename: "notes.txt" } }),
			node("message/rfc822", "5", { childNodes: [node("text/plain", "5.1")] }),
		],
	});
	const { text, files } = partsOf(structure);
	expect(text).toMatchObject({ part: "1.1", type: "text/plain", charset: "utf-8" });
	expect(files.map((leaf) => [leaf.part, leaf.name, leaf.bytes])).toEqual([["2", "bill.pdf", 300], ["3", "logo.png", 400], ["4", "notes.txt", 400], ["5", null, 400]]);
	expect(hasFiles(files)).toBe(true);
	// A picture shown inside the text is not an attached file.
	expect(hasFiles(files.filter((leaf) => leaf.part === "3"))).toBe(false);
	// A mail of one part has no part number in its structure.
	expect(partsOf({ type: "text/html", size: 10 }).text).toMatchObject({ part: "1", type: "text/html" });
	expect(partsOf(undefined)).toEqual({ text: null, files: [] });
});

test("a text part the sender attached is a file, with or without a name, wherever it stands", () => {
	const structure = node("multipart/mixed", "", {
		childNodes: [node("text/plain", "1", { disposition: "attachment" }), node("text/html", "2"), node("text/html", "3", { disposition: "ATTACHMENT" })],
	});
	const { text, files } = partsOf(structure);
	expect(text).toMatchObject({ part: "2", type: "text/html" });
	expect(files.map((leaf) => [leaf.part, leaf.name])).toEqual([["1", null], ["3", null]]);
	expect(hasFiles(files)).toBe(true);
	// Text marked to be shown stays the mail's text.
	expect(partsOf(node("text/plain", "1", { disposition: "inline" })).text?.part).toBe("1");
});

test("the first bytes of a part read as text, whatever its encoding and charset", () => {
	const words = "Çok teşekkürler, görüşürüz!";
	expect(decoded(Buffer.from(words), "8bit", "utf-8")).toBe(words);
	// The first bytes of a part end where they end: here inside a base64 group and inside the letter "ü".
	const cut = Buffer.from(Buffer.from(words).toString("base64").replace(/(.{8})/g, "$1\r\n").slice(0, 22));
	expect(decoded(cut, "base64", "utf-8")).toBe("Çok teşekk");
	expect(decoded(Buffer.from("Gr=FC=DFe aus K=F6ln, soft=\r\nbreak"), "quoted-printable", "iso-8859-1")).toBe("Grüße aus Köln, softbreak");
	expect(decoded(Buffer.from([0x82, 0xb1, 0x82, 0xf1]), "8bit", "shift_jis")).toBe("こん");
	expect(decoded(Buffer.from("plain"), "7bit", "no-such-charset")).toBe("plain");
	expect(previewOf("<style>p{}</style><p>Your code is <b>1234</b>.</p>\r\n<p>Bye</p>", "text/html")).toBe("Your code is 1234. Bye");
});

test("a mail leaves without its Bcc line", () => {
	const raw = Buffer.from("From: a@x\r\nBcc: hidden@x,\r\n other@x\r\nTo: b@y\r\nSubject: Hi\r\n\r\nBcc: this line is text\r\n");
	expect(withoutBcc(raw).toString()).toBe("From: a@x\r\nTo: b@y\r\nSubject: Hi\r\n\r\nBcc: this line is text\r\n");
	const last = Buffer.from("From: a@x\r\nbcc: hidden@x\r\n\r\nbody");
	expect(withoutBcc(last).toString()).toBe("From: a@x\r\n\r\nbody");
	// A draft written with bare line feeds: its header block ends at the first empty line all the same.
	const bare = Buffer.from("From: a@x\nBcc: hidden@x\nTo: b@y\n\nBcc: this line is text\n");
	expect(withoutBcc(bare).toString()).toBe("From: a@x\r\nTo: b@y\r\n\r\nBcc: this line is text\n");
	expect(withoutBcc(Buffer.from("From: a@x\n\nbody")).toString()).toBe("From: a@x\n\nbody");
});

test("a header block with a line that names no header keeps it apart from the header before", () => {
	const block = Buffer.from("Authentication-Results: mx.example.com; dmarc=fail\r\nnot a header\r\n dmarc=pass\r\nSubject: Hi\r\n\r\n");
	expect(headersOf(block)).toEqual([
		{ name: "Authentication-Results", value: " mx.example.com; dmarc=fail" },
		{ name: "Subject", value: " Hi" },
	]);
});

test("a transfer encoding is undone as RFC 2045 writes it", () => {
	// Space after a soft line break is the encoder's, not the text's.
	expect(decoded(Buffer.from("soft=  \r\nbreak"), "quoted-printable", "utf-8")).toBe("softbreak");
	// Each line padded on its own.
	expect(decoded(Buffer.from("SGk=\r\nIQ==\r\n"), "base64", "utf-8")).toBe("Hi!");
});

test("what a mail server answers becomes a fault the tools know", () => {
	const fault = (thrown: object) => faultOf(Object.assign(new Error("x"), thrown)) as MailServerError;
	expect(fault({ authenticationFailed: true, serverResponseCode: "AUTHENTICATIONFAILED" }).fault).toBe("refused");
	expect(fault({ code: "EAUTH", response: "535 5.7.8 Authentication credentials invalid." }).fault).toBe("refused");
	// Turned away for a reason that is not the password: the mailbox is not marked for a new one.
	expect(fault({ authenticationFailed: true, responseText: "Too many simultaneous connections." }).fault).toBe("unreachable");
	expect(fault({ authenticationFailed: true, serverResponseCode: "UNAVAILABLE" }).fault).toBe("unreachable");
	expect(fault({ code: "EAUTH", response: "454 4.7.0 Cannot authenticate now", responseCode: 454 }).fault).toBe("unreachable");
	expect(fault({ code: "ETIMEDOUT" }).fault).toBe("unreachable");
	expect(fault({ responseStatus: "NO", responseText: "No such mailbox", serverResponseCode: "NONEXISTENT" })).toMatchObject({ fault: "method", type: "NONEXISTENT" });
	expect(fault({ code: "EENVELOPE", response: "550 No such user" }).fault).toBe("method");
	// A mistake of ours stays one.
	const ours = Object.assign(new Error("bad query"), { code: "InvalidSearchQuery" });
	expect(faultOf(ours)).toBe(ours);
	const bug = new TypeError("x is undefined");
	expect(faultOf(bug)).toBe(bug);
});
