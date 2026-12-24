// get_code: the newest sign-in code or confirm link in the mailbox. The one tool a `codes` grant opens: it answers the code and
// the address that sent it, never a word the sender chose: no subject, no sender name, no text.
import * as z from "zod";
import type { Taken } from "../core/shield.ts";
import type { Filter } from "../mail/model.ts";
import { textOfPart } from "../text/clean.ts";
import { codeOf, confirmActionLinkOf, isSecurityMail, linkOf, otpTokenOf } from "../text/codes.ts";
import { boxTool, lookUntil, Told, type View, WAIT } from "./kit.ts";
import { bodyOf } from "./read.ts";
import { addressesShown, keptWhy, needsHeaders, viewFilter, withheld } from "./view.ts";

const MINUTES_DEFAULT = 15;
const MINUTES_MAX = 60;
/** How many of the newest sign-in mails are opened to look for a code. */
const OPENED_MAX = 3;
const CANDIDATES = 10;
/** Said whether or not such a mail came, so it tells nothing of one. */
const NONE = "No sign-in mail arrived in that time. Call again with wait_seconds once it is sent. Mailvalet's own sign-in codes are never shown to agents: the person reads those in their mail app.";

export const getCode = boxTool({
	name: "get_code",
	title: "Get sign-in code",
	description: "The newest sign-in code or confirm link that arrived by mail, with the address that sent it.",
	need: "codes",
	access: "read",
	destructive: false,
	openWorld: false,
	input: {
		from: z.string().max(254).optional().describe("Sender's address, domain or name"),
		minutes: z.number().int().min(1).max(MINUTES_MAX).default(MINUTES_DEFAULT).describe("How far back to look"),
		wait_seconds: WAIT.optional().describe("With none yet, how long to wait for one to arrive"),
	},
	output: {
		found: z.boolean(),
		code: z.string().optional(),
		origin: z.string().optional(),
		link: z.string().optional(),
		from: z.string().optional(),
		received_at: z.string().optional(),
		note: z.string().optional(),
	},
	run: async (ctx, args) => {
		const { env, server } = ctx;
		const started = Math.floor(Date.now() / 1000);
		const mail = await server.shape();
		// The time looked back from stays the call's own; what the grant shows is read at each look.
		const since = new Date((ctx.now - args.minutes * 60) * 1000).toISOString();
		const asked: Filter[] = [{ after: since }, ...(args.from ? [{ from: args.from }] : [])];
		const look = async ({ box, now }: View) => {
			const withHeaders = needsHeaders(box.rules);
			const found = await server.search({ filter: viewFilter(box.rules, mail.folders, now, asked), limit: CANDIDATES, position: 0, withHeaders });
			// Mailvalet's own sign-in mail is no code for an agent: it would open the person's panel (`keptWhy`).
			const eligible = found.mails.filter((one) => {
				const why = keptWhy(box.rules, one, mail.folders, now, env.MAIL_FROM);
				withheld(ctx.shield, why, one.id);
				return why === null && !(one.isBulk && !otpTokenOf(one.otpToken));
			});
			const isMarked = (one: (typeof eligible)[number]): boolean => isSecurityMail(one.subject ?? "", one.preview, one.otpToken);
			const picked = new Set([
				...eligible.filter(isMarked).slice(0, OPENED_MAX),
				...eligible.filter((one) => !isMarked(one)).slice(0, OPENED_MAX),
			].map((one) => one.id));
			// Read again whole, with what the rules need to check it: the code comes from this mail, so this mail is what must be in view.
			const ids = eligible.filter((one) => picked.has(one.id)).map((one) => one.id);
			const wholes = await server.fulls(ids, withHeaders, true);
			const order = new Map(ids.map((id, index) => [id, index]));
			wholes.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
			for (const whole of wholes) {
				const at = ctx.now + Math.max(0, Math.floor(Date.now() / 1000) - started);
				if (!ids.includes(whole.id)) continue;
				const why = keptWhy(box.rules, whole, mail.folders, at, env.MAIL_FROM);
				withheld(ctx.shield, why, whole.id);
				if (why !== null) continue;
				const token = otpTokenOf(whole.otpToken);
				if (whole.isBulk && !token) continue;
				const htmlParts = [
					...new Set(
						[...(whole.htmlBody ?? []), ...whole.textBody.filter((part) => part.type.toLowerCase() === "text/html")]
							.map((part) => (part.partId ? whole.bodyValues[part.partId]?.value : undefined))
							.filter((value): value is string => typeof value === "string" && value.length > 0),
					),
				];
				let actionLink: string | null = null;
				for (const raw of htmlParts) {
					actionLink = confirmActionLinkOf(raw);
					if (actionLink) break;
				}
				const security = isSecurityMail(whole.subject ?? "", whole.preview, whole.otpToken);
				if (!security && !actionLink) continue;
				// Text the sender hid could carry a decoy code, so codes are looked for in the cleaned text, and what it left out is counted.
				const taken: Taken = new Set();
				const body = security ? bodyOf(whole, taken) : "";
				const htmlText = security ? htmlParts.map((raw) => textOfPart(raw, "text/html", taken)).filter(Boolean).join("\n\n") : "";
				const code = token?.code ?? (security ? (codeOf(whole.subject ?? "", body) ?? (htmlText ? codeOf(whole.subject ?? "", htmlText) : null)) : null);
				const link = actionLink ?? (security ? (linkOf(body) ?? (htmlText ? linkOf(htmlText) : null)) : null);
				const [from] = addressesShown(whole.from, taken);
				ctx.shield.addTaken(taken, whole.id);
				if (code || link) {
					return new Told(
						{ found: true, ...(code ? { code } : {}), ...(token?.origin ? { origin: token.origin } : {}), ...(link ? { link } : {}), ...(from ? { from } : {}), received_at: whole.receivedAt },
						{ mails: [whole.id], count: 1 },
					);
				}
			}
			return null;
		};
		// No wait past the room for a sender rule's checks: a code that comes after could not be checked.
		return (await lookUntil(ctx, args.wait_seconds ?? 0, look, (found) => found !== null || ctx.room() < 1)) ?? { found: false, note: NONE };
	},
});
