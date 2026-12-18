// The person's own Cloudflare account, reached with the one-time token of a setup (cloudflare-setup.ts). The token goes only to
// CLOUDFLARE_API, in the setup's own request, and is never kept, logged or answered. Each call names the permission it needs, so a
// refusal tells which one the token lacks. Every answer is read through a schema; one that does not fit is a failure, never taken
// as it came.
import * as z from "zod";
import { jsonWithin } from "../core/bounded.ts";
import { PERMISSIONS, type Permission } from "./cloudflare-token.ts";

export const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const CALL_MS = 10_000;
const ANSWER_BYTES = 1_048_576;
const SAID_MAX = 200;
/** Cloudflare's error codes for a token it cannot read: malformed or unknown. */
const BAD_TOKEN = new Set([1000, 6003, 6103, 6111, 9106]);
const NOT_FOUND = 404;

export type CloudflareFault = "token_refused" | "missing_permission" | "cloudflare_said" | "cloudflare_down";

/** Cloudflare said no, or did not answer as it should. `said` is for the person; `status` is Cloudflare's HTTP status. */
export class CloudflareError extends Error {
	constructor(
		readonly code: CloudflareFault,
		said: string,
		readonly status: number | null = null,
	) {
		super(said);
	}
}

const DOWN = "Cloudflare did not answer. Try again later.";
const SHAPE = "Cloudflare answered in a shape this copy does not read.";
const ENVELOPE = z.object({
	success: z.boolean(),
	errors: z.array(z.object({ code: z.number(), message: z.string() })).max(20).default([]),
	result: z.unknown(),
});
type Said = z.infer<typeof ENVELOPE>["errors"];

/** One line of what Cloudflare said, without control characters. */
const clip = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, SAID_MAX);

/** One call: the path under CLOUDFLARE_API, its JSON or form body, and the permission it needs. */
export type Ask = { method?: "GET" | "POST" | "PUT" | "PATCH"; path: string; json?: unknown; form?: FormData; need: Permission };
export type Cloudflare = <S extends z.ZodType>(ask: Ask, schema: S) => Promise<z.output<S>>;

function faultOf(status: number, errors: Said, need: Permission): CloudflareError {
	if (status === 401 || errors.some((one) => BAD_TOKEN.has(one.code))) return new CloudflareError("token_refused", "Cloudflare did not take the token. Make a new one with the link.", status);
	if (status === 403) {
		return new CloudflareError("missing_permission", `The token lacks ${PERMISSIONS[need].name}. Make a new one with the link, and keep every permission it fills in.`, status);
	}
	if (status === 429 || status >= 500) return new CloudflareError("cloudflare_down", DOWN, status);
	return new CloudflareError("cloudflare_said", `Cloudflare said: ${clip(errors[0]?.message ?? `HTTP ${status}`)}`, status);
}

/** A caller of the API with `token`. It sends the token to CLOUDFLARE_API only, and follows no redirect. */
export function cloudflareWith(token: string): Cloudflare {
	return async (ask, schema) => {
		const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
		if (ask.json !== undefined) headers["content-type"] = "application/json";
		const body = ask.form ?? (ask.json === undefined ? undefined : JSON.stringify(ask.json));
		const init: RequestInit = { method: ask.method ?? "GET", headers, body, redirect: "manual", signal: AbortSignal.timeout(CALL_MS) };
		const answer = await fetch(`${CLOUDFLARE_API}${ask.path}`, init).catch(() => null);
		if (!answer) throw new CloudflareError("cloudflare_down", DOWN);
		const read = ENVELOPE.safeParse(await jsonWithin(answer, ANSWER_BYTES));
		if (!answer.ok || (read.success && !read.data.success)) throw faultOf(answer.status, read.success ? read.data.errors : [], ask.need);
		const result = read.success ? schema.safeParse(read.data.result) : null;
		if (!result?.success) throw new CloudflareError("cloudflare_down", SHAPE, answer.status);
		return result.data;
	};
}

/** The answer of a read, or null when Cloudflare has no such thing (404). */
export async function foundOr<T>(read: Promise<T>): Promise<T | null> {
	try {
		return await read;
	} catch (error) {
		if (error instanceof CloudflareError && error.status === NOT_FOUND) return null;
		throw error;
	}
}

/** An id Cloudflare gives, safe to put in a path. */
export const CF_ID = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const ZONE = z.object({ id: CF_ID, name: z.string().max(253), account: z.object({ id: CF_ID }) });
export type Zone = z.infer<typeof ZONE>;
const ZONES_LISTED = 5;

/** The zone of the person's account that holds `name`: the name itself, or the nearest name above it down to `apex`. */
export async function zoneOf(cf: Cloudflare, name: string, apex: string): Promise<Zone | null> {
	const labels = name.split(".");
	for (let at = 0; at < labels.length; at += 1) {
		const candidate = labels.slice(at).join(".");
		const listed = await cf({ path: `/zones?name=${encodeURIComponent(candidate)}&per_page=${ZONES_LISTED}`, need: "zone" }, z.array(ZONE).max(ZONES_LISTED));
		const zone = listed.find((one) => one.name.toLowerCase() === candidate);
		if (zone) return zone;
		if (candidate === apex) return null;
	}
	return null;
}
