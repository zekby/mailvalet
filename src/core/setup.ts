// Whether this copy is set up. A copy that is not answers 503 and nothing else (src/index.ts): the sign-in library signs
// sessions with a published default when it gets no secret, and an address that is not set must never be read from a request.
import { base64 } from "@better-auth/utils/base64";
import type { Env } from "./env.ts";

const TOKEN_KEY_BYTES = 32;
export const AUTH_SECRET_MIN = 32;

/** An address with nothing after the host: `https://mail.example.com`, or `http://localhost:8787` on a developer's machine. */
export function isSiteAddress(value: string | undefined): boolean {
	if (!value || !URL.canParse(value)) return false;
	const url = new URL(value);
	return url.origin === value && (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost"));
}

function isTokenKey(value: string | undefined): boolean {
	if (!value) return false;
	try {
		return base64.decode(value).length === TOKEN_KEY_BYTES;
	} catch {
		return false;
	}
}

type Setup = Pick<Env, "PUBLIC_URL" | "TOKEN_KEY" | "AUTH_SECRET">;

/** The names of the settings that are missing or wrong, never their values. Empty: the copy is set up. */
export function notSetUp(env: Partial<Setup>): (keyof Setup)[] {
	const wrong: (keyof Setup)[] = [];
	if (!isSiteAddress(env.PUBLIC_URL)) wrong.push("PUBLIC_URL");
	if (!isTokenKey(env.TOKEN_KEY)) wrong.push("TOKEN_KEY");
	if ((env.AUTH_SECRET ?? "").length < AUTH_SECRET_MIN) wrong.push("AUTH_SECRET");
	return wrong;
}
