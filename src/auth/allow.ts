// SIGN_IN_ALLOW: who may hold an account on this copy. It is read at every use, so taking an address off the list ends what
// that account could do at the next request: a new session, a session it has, and every call of its agents and managers.
import type { Env } from "../core/env.ts";
import { matches } from "../grants/rules.ts";

/** SIGN_IN_ALLOW on a copy anyone may sign in to. */
const ANYONE = "*";

/** Whether an address may sign in: the addresses and `*@domain`s SIGN_IN_ALLOW lists, anyone when it lists `*`, nobody while it is unset. */
export function maySignIn(env: Pick<Env, "SIGN_IN_ALLOW">, email: string): boolean {
	const allowed = (env.SIGN_IN_ALLOW ?? "")
		.split(",")
		.map((one) => one.trim().toLowerCase())
		.filter(Boolean);
	return allowed.includes(ANYONE) || matches(allowed, email);
}

/**
 * Whether the account is still let in. The account's own address counts, never the address a linked provider reports: a provider
 * account signs in as the account it was linked to, whatever address it carries.
 */
export async function stillAllowed(env: Pick<Env, "DB" | "SIGN_IN_ALLOW">, userId: string): Promise<boolean> {
	const email = await env.DB.prepare(`SELECT email FROM "user" WHERE id = ?1`).bind(userId).first<string>("email");
	return typeof email === "string" && maySignIn(env, email);
}
