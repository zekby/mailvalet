// The door of `mta` domains: this copy's own MTA calls here at each SMTP stage through its MTA Hooks (the JSON protocol of Stalwart,
// stalw.art/docs/api/mta-hooks), signed in with GATE_HOOK_KEY. At RCPT an address that is no open inbox is turned away; at DATA the
// mail goes through the gate for each recipient, and the MTA is told to discard its own copy once the gate wrote it, to turn it
// away, or to try later (a 451). Off unless INBOX_MX and GATE_HOOK_KEY are both set; then it answers 404 like any unknown path.
import * as z from "zod";
import { jsonWithin } from "../../core/bounded.ts";
import type { Env } from "../../core/env.ts";
import { mtaOn } from "../../domains/names.ts";
import { DKIM_CHECK, type Door, inboxAt } from "../inbound.ts";
import { GATE_BYTES_MAX } from "../limits.ts";
import { NO_SUCH, type Opener, type Received, receive } from "../receive.ts";
import { said } from "./answer.ts";

const MTA: Door = { kind: "mta" };
/** The mail's text comes inside JSON, where escaping can double it. */
const HOOK_BYTES = GATE_BYTES_MAX * 2 + 65_536;
const RECIPIENTS_MAX = 100;
const HOOK = z.object({
	context: z.object({ stage: z.enum(["connect", "ehlo", "auth", "mail", "rcpt", "data"]) }),
	envelope: z.object({ to: z.array(z.object({ address: z.string().max(320) })).max(RECIPIENTS_MAX) }).nullish(),
	message: z.object({ headers: z.array(z.tuple([z.string(), z.string()])).max(2000), contents: z.string() }).nullish(),
});
type Hook = z.infer<typeof HOOK>;

/** What the MTA does next (Stalwart's Response): `discard` answers the sender 250 and keeps nothing. */
export type HookAnswer = { action: "accept" | "discard" | "reject"; response?: { status: number; enhanced_status: string; message: string } };
const ACCEPT: HookAnswer = { action: "accept" };
const turnedAway = (message: string): HookAnswer => ({ action: "reject", response: { status: 550, enhanced_status: "5.1.1", message } });
const later = (message: string): HookAnswer => ({ action: "reject", response: { status: 451, enhanced_status: "4.3.0", message } });

/** Whether the request signs in with GATE_HOOK_KEY: as a Basic password (Stalwart's `auth.secret`) or a Bearer token. */
async function signedIn(key: string, authorization: string | null): Promise<boolean> {
	const [scheme = "", value = ""] = (authorization ?? "").split(" ", 2);
	let given: string | null = null;
	if (scheme.toLowerCase() === "bearer") given = value;
	if (scheme.toLowerCase() === "basic") {
		try {
			const pair = atob(value);
			given = pair.slice(pair.indexOf(":") + 1);
		} catch {
			given = null;
		}
	}
	if (given === null) return false;
	const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
	const [a, b] = await Promise.all([digest(given), digest(key)]);
	return a.reduce((differs, byte, at) => differs | (byte ^ (b[at] ?? 0)), 0) === 0;
}

/** The mail as it came: the MTA hands its headers apart from its body, each header's value as written after the colon. */
function rawOf(message: NonNullable<Hook["message"]>): Uint8Array {
	const head = message.headers.map(([name, value]) => `${name}:${value.endsWith("\n") ? value : `${value}\r\n`}`).join("");
	return new TextEncoder().encode(`${head}\r\n${message.contents}`);
}

function answerOf(received: readonly Received[]): HookAnswer {
	const waiting = received.find((one): one is { retry: string } => "retry" in one);
	if (waiting) return later(waiting.retry);
	if (received.some((one) => "mail" in one)) return { action: "discard" };
	const away = received.find((one): one is { reject: string } => "reject" in one);
	return turnedAway(away?.reject ?? NO_SUCH);
}

export async function mtaDoor(env: Env, request: Request, now: number, opener?: Opener): Promise<Response> {
	if (!mtaOn(env) || !env.GATE_HOOK_KEY) return said(404, "not_found");
	if (!(await signedIn(env.GATE_HOOK_KEY, request.headers.get("authorization")))) return said(401, "unsigned");
	const hook = HOOK.safeParse(await jsonWithin(request, HOOK_BYTES));
	if (!hook.success) return said(400, "shape");
	const recipients = (hook.data.envelope?.to ?? []).map((one) => one.address);
	if (hook.data.context.stage === "rcpt") {
		const found = await inboxAt(env, recipients.at(-1) ?? "", MTA);
		return Response.json(found && !found.hold.paused ? ACCEPT : turnedAway(NO_SUCH));
	}
	if (hook.data.context.stage !== "data" || !hook.data.message) return Response.json(ACCEPT);
	const raw = rawOf(hook.data.message);
	const received: Received[] = [];
	for (const to of new Set(recipients)) received.push(await receive(env, { to, raw, size: raw.byteLength, door: MTA, sender: DKIM_CHECK }, now, opener));
	return Response.json(answerOf(received));
}
