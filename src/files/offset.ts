// Where a long file goes on: an opaque word the agent gives back as `offset`. It names a place in the file and the form it was
// read in, so a word from one kind of file is refused by another. Nothing is stored: the file is read again from that place.
import { base64Url } from "@better-auth/utils/base64";
import type { Reader } from "./kind.ts";

/** `unit`: a page of a PDF, an event of an invite, 0 for text. `chars`: characters into that unit. */
export type Place = { unit: number; chars: number };
/** How a file was read: an invite that holds no event is read as text, so its words go on as text. */
export type Form = "text" | "pdf" | "invite";
export type Opened = { form: Form; place: Place };

const START: Place = { unit: 0, chars: 0 };
const SHAPE = /^([tpe])(\d{1,7})\.(\d{1,9})$/;
const LETTER: Record<Form, string> = { text: "t", pdf: "p", invite: "e" };
/** The forms each reader gives words for; the first is where it starts. */
const FORMS: Record<Reader, readonly Form[]> = { text: ["text"], page: ["text"], pdf: ["pdf"], image: ["text"], invite: ["invite", "text"] };

export const offsetOf = (form: Form, place: Place): string => base64Url.encode(`${LETTER[form]}${place.unit}.${place.chars}`, { padding: false });

/** The form and place an `offset` names; the start without one, null for a word this reader did not give. */
export function openedOf(reader: Reader, offset: string | undefined): Opened | null {
	const forms = FORMS[reader];
	if (offset === undefined) return { form: forms[0] ?? "text", place: START };
	let said: string;
	try {
		said = new TextDecoder().decode(base64Url.decode(offset));
	} catch {
		return null;
	}
	const found = SHAPE.exec(said);
	const form = forms.find((one) => LETTER[one] === found?.[1]);
	if (!found || !form) return null;
	return { form, place: { unit: Number(found[2]), chars: Number(found[3]) } };
}
