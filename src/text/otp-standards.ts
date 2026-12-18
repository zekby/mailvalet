// Standard machine-readable OTP and confirmation formats: IETF draft-goto-otp-token (RFC 8941) and Schema.org ConfirmAction / OneTimeAction JSON-LD.
import { Parser } from "htmlparser2";
import { type BareItem, parseItem, serializeItem } from "structured-headers";
import { withoutInvisible } from "./invisible.ts";

const CODE_MIN = 4;
const CODE_MAX = 32;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

const ACTION_TYPE = /^(?:https?:\/\/schema\.org\/)?(?:ConfirmAction|OneTimeAction)$/i;
const MAX_BLOCKS = 8;
const MAX_BLOCK_BYTES = 65_536;
const MAX_DEPTH = 8;

function isHttpsOrigin(value: string): boolean {
	if (!URL.canParse(value)) return false;
	const parsed = new URL(value);
	return parsed.protocol === "https:" && parsed.origin === value;
}

/** Parses an `OTP-Token` header (`draft-goto-otp-token`) using RFC 8941 Structured Field Values. */
export function otpTokenOf(header: string | null | undefined): { code: string; origin?: string } | null {
	const trimmed = header?.trim() ?? "";
	if (!trimmed) return null;
	try {
		const [bare, params] = parseItem(trimmed);
		if (typeof bare !== "string") return null;
		const code = withoutInvisible(bare).trim();
		if (code.length < CODE_MIN || code.length > CODE_MAX || CONTROL_CHARS.test(code)) return null;
		const rawOrigin = params.get("origin");
		const origin = typeof rawOrigin === "string" && isHttpsOrigin(rawOrigin) ? rawOrigin : undefined;
		return { code, ...(origin ? { origin } : {}) };
	} catch {
		return null;
	}
}

/** Formats an `OTP-Token` header (`draft-goto-otp-token`) as an RFC 8941 Structured Field Item. */
export function formatOtpToken(code: string, origin: string): string {
	return serializeItem([code, new Map<string, BareItem>([["origin", origin]])]);
}

function validActionUrl(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const url = withoutInvisible(raw).trim();
	if (!url || /[{}\s]/.test(url) || !URL.canParse(url)) return null;
	return new URL(url).protocol === "https:" ? url : null;
}

const firstObject = (value: unknown): Record<string, unknown> | null => {
	const item = Array.isArray(value) ? value[0] : value;
	return item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : null;
};

function actionUrlOf(obj: Record<string, unknown>): string | null {
	const handler = firstObject(obj.handler);
	const target = firstObject(obj.target);
	const rawTarget = typeof obj.target === "string" ? obj.target : Array.isArray(obj.target) && typeof obj.target[0] === "string" ? obj.target[0] : null;
	for (const candidate of [handler?.url, target?.urlTemplate, target?.url, rawTarget, obj.url]) {
		const valid = validActionUrl(candidate);
		if (valid) return valid;
	}
	return null;
}

const isConfirmType = (value: unknown): boolean =>
	typeof value === "string" ? ACTION_TYPE.test(value.trim()) : Array.isArray(value) && value.some((one) => typeof one === "string" && ACTION_TYPE.test(one.trim()));

function findActionLink(node: unknown, depth: number): string | null {
	if (depth > MAX_DEPTH || node === null || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findActionLink(item, depth + 1);
			if (found) return found;
		}
		return null;
	}
	const obj = node as Record<string, unknown>;
	if (isConfirmType(obj["@type"])) {
		const url = actionUrlOf(obj);
		if (url) return url;
	}
	for (const key of ["potentialAction", "@graph"] as const) {
		if (key in obj) {
			const found = findActionLink(obj[key], depth + 1);
			if (found) return found;
		}
	}
	return null;
}

/** Extracts an HTTPS confirmation link from Schema.org `ConfirmAction` / `OneTimeAction` JSON-LD in HTML email bodies. */
export function confirmActionLinkOf(html: string): string | null {
	let blocks = 0;
	let inLdJson = false;
	let tooLong = false;
	let buffer = "";
	let found: string | null = null;
	const parser = new Parser({
		onopentag(name, attributes) {
			if (found || blocks >= MAX_BLOCKS || name !== "script") return;
			const mediaType = attributes.type?.split(";", 1)[0]?.trim().toLowerCase();
			if (mediaType !== "application/ld+json") return;
			blocks += 1;
			inLdJson = true;
			buffer = "";
			tooLong = false;
		},
		ontext(chunk) {
			if (!inLdJson || tooLong) return;
			if (buffer.length + chunk.length > MAX_BLOCK_BYTES) {
				tooLong = true;
				buffer = "";
				return;
			}
			buffer += chunk;
		},
		onclosetag(name) {
			if (!inLdJson || name !== "script") return;
			inLdJson = false;
			if (found || tooLong) {
				buffer = "";
				return;
			}
			const body = buffer.trim();
			buffer = "";
			if (!body) return;
			try {
				found = findActionLink(JSON.parse(body), 0);
			} catch {
				// Malformed JSON-LD block is ignored.
			}
		},
	});
	parser.write(html);
	parser.end();
	return found;
}
