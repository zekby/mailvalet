// organize_mail: marks mail read or flagged, or moves it to another folder. Trash and Junk each only when the grant's rule for it says so.
import * as z from "zod";
import { folderOfRole } from "../mail/model.ts";
import { boxTool, Limit, MAIL, Told, where } from "./kit.ts";
import { folderNamed, hiddenWhy, needsHeaders, withheld } from "./view.ts";

const MAILS_MAX = 50;
const HIDING_ROLES = ["trash", "junk"] as const;
type HidingRole = (typeof HIDING_ROLES)[number];
const HIDING_NAMES: Record<HidingRole, string> = { trash: "Trash", junk: "Junk" };
const hidingRole = (name: string | null | undefined): HidingRole | undefined => HIDING_ROLES.find((role) => role === name);
const NEW_IDS = "A moved mail has a new id on this mail server: use `new_ids`. For a moved mail that is not in it, search again.";
const NOT_CHANGED = "`not_changed`: not mail this agent can read, or the mail server refused.";
const UNCHECKED = "Mailvalet checks a limited number of senders in one call: some of `not_changed` are not checked yet. Call again with them.";

export const organizeMail = boxTool({
	name: "organize_mail",
	title: "Organize mail",
	description: "Marks mails read, unread, flagged or unflagged, moves them to a folder, or both. Nothing is deleted for good.",
	need: "organize",
	access: "write",
	destructive: true,
	openWorld: false,
	input: {
		mails: z.array(MAIL).min(1).max(MAILS_MAX).describe("`mail` ids from search_mail"),
		mark: z.enum(["read", "unread", "flagged", "unflagged"]).optional(),
		move_to: z.string().max(200).optional().describe("A folder name from list_mailboxes, or `archive`, `trash`, `junk`"),
	},
	output: {
		changed: z.array(z.string()),
		new_ids: z.record(z.string(), z.string()).optional().describe("Old id to new id"),
		not_changed: z.array(z.string()).optional(),
		note: z.string().optional(),
	},
	run: async ({ env, box, server, now, shield, room }, args) => {
		if (!args.mark && !args.move_to) throw new Limit("Give `mark`, `move_to` or both.");
		const mail = await server.shape();
		const allowed = (role: HidingRole) => {
			if (box.rules[role] === true) return;
			throw new Limit(`This agent may not move mail to ${HIDING_NAMES[role]}. The person can allow it in their Mailvalet panel.`, where(env, "agents"), "trash_junk");
		};
		let target: string | null = null;
		if (args.move_to) {
			const asked = hidingRole(args.move_to.trim().toLowerCase());
			if (asked) allowed(asked);
			const folder = asked ? folderOfRole(mail.folders, asked) : folderNamed(mail, box.rules, args.move_to);
			if (!folder) throw new Limit(`This mailbox has no ${asked} folder.`);
			const role = hidingRole(folder.role);
			if (role) allowed(role);
			target = folder.id;
		}
		const ids = [...new Set(args.mails)];
		const withHeaders = needsHeaders(box.rules);
		// Under a sender rule no more mails than the call can check: the rest are not changed, and not counted as hidden.
		const looked = withHeaders ? ids.slice(0, room()) : ids;
		const shown = (await server.heads(looked, withHeaders)).filter((one) => {
			const why = hiddenWhy(box.rules, one, mail.folders, now, env.MAIL_FROM);
			withheld(shield, why, one.id);
			return why === null;
		});
		const { failed, renamed } = await server.organize(shown, args.mark ?? null, target ? { to: target, visible: box.rules.folders ?? null } : null);
		const changed = shown.map((one) => one.id).filter((id) => !failed.includes(id));
		const skipped = ids.filter((id) => !changed.includes(id));
		const moved = Object.keys(renamed).length > 0;
		const newIds = Object.fromEntries(Object.entries(renamed).filter((pair): pair is [string, string] => pair[1] !== null));
		const notes = [...(moved ? [NEW_IDS] : []), ...(skipped.length > 0 ? [NOT_CHANGED] : []), ...(looked.length < ids.length ? [UNCHECKED] : [])];
		const answer = {
			changed,
			...(moved ? { new_ids: newIds } : {}),
			...(skipped.length > 0 ? { not_changed: skipped } : {}),
			...(notes.length > 0 ? { note: notes.join(" ") } : {}),
		};
		return new Told(answer, { mails: changed, count: changed.length });
	},
});
