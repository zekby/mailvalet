// Limits that keep an open sign-up cheap to abuse-proof: per address and per person (src/guards/attempts.ts), per IP address (Workers
// rate limiting bindings, wrangler.jsonc `ratelimits`), and for everyone together, so one script cannot spend the mail server's
// reputation or the free D1 allowance.
import type { MiddlewareHandler } from "hono";
import { mayTry } from "./attempts.ts";
import { type Env, nowSeconds } from "../core/env.ts";

/** Hourly caps for everyone together. */
export const ALL_CODES_AN_HOUR = 300;
export const ALL_SIGN_UPS_AN_HOUR = 200;
export const ALL_REGISTRATIONS_AN_HOUR = 600;

/** The attempt key of a cap for everyone. `*` is never an address or a person id, so it never meets a per-address key. */
export const everyone = (what: "code" | "sign-up" | "register"): string => `${what}:*`;

const TOO_MANY = "Too many tries. Wait a minute and try again.";
const BUSY = "Mailvalet is busy right now. Try again in an hour.";

/** Refuses an address past its binding's limit: the client's IP as Cloudflare saw it. */
export const perIp =
	(limiter: (env: Env) => RateLimit): MiddlewareHandler<{ Bindings: Env }> =>
	async (c, next) => {
		const { success } = await limiter(c.env).limit({ key: c.req.header("cf-connecting-ip") ?? "unknown" });
		if (!success) return c.text(TOO_MANY, 429, { "retry-after": "60" });
		await next();
	};

/** Refuses past an hourly cap for everyone. */
export const forEveryone =
	(what: "register", max: number): MiddlewareHandler<{ Bindings: Env }> =>
	async (c, next) => {
		if (!(await mayTry(c.env.DB, everyone(what), max, nowSeconds()))) return c.text(BUSY, 503, { "retry-after": "3600" });
		await next();
	};
