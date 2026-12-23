// What the tests of outreach limits share (src/mail/outreach.test.ts, src/mail/reached.test.ts).
import type { Outreach } from "../grants/outreach.ts";
import { setOutreach } from "../mail/outreach.ts";
import { type Client, type Rig, USER } from "./mcp.ts";

/** Sets the limits of the rig's mailbox. */
export async function limit(r: Rig, limits: Outreach): Promise<void> {
	if (!(await setOutreach(r.db, USER, r.mailbox, limits))) throw new Error("no mailbox");
}

/** Writes a draft and sends it: the answer of send_mail. */
export async function mail(r: Rig, args: Record<string, unknown>, by: Client = r, how: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
	const draft = await by.call("draft_mail", { mailbox: r.mailbox, subject: "Hello", body: "Hi", ...args });
	if (draft.error) throw new Error(String(draft.error));
	return by.call("send_mail", { mailbox: r.mailbox, draft: draft.draft, ...how });
}

/** How many people the record holds. */
export const rows = (r: Rig): number => Number(r.db.sqlite.prepare("SELECT count(*) AS n FROM outreach").get()?.n);
