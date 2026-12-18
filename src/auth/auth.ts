// Sign-in (a code by email, or a Google or GitHub account) and the OAuth server MCP clients use (ARCHITECTURE.md).
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { emailOTP, jwt } from "better-auth/plugins";
import { mayTry } from "../guards/attempts.ts";
import { type Env, nowSeconds } from "../core/env.ts";
import { later } from "../core/later.ts";
import { ALL_SIGN_UPS_AN_HOUR, everyone } from "../guards/limits.ts";
import { logFailure } from "../core/logs.ts";
import { count, type SignUp } from "../core/metrics.ts";
import { mailOn, notice, smtp, type Transport } from "../mail/send.ts";
import { alertSignIn } from "../telegram/alerts.ts";
import { formatOtpToken } from "../text/otp-standards.ts";
import { maySignIn, stillAllowed } from "./allow.ts";
import { PROVIDERS, type Provider } from "./providers.ts";

export const AUTH_PATH = "/api/auth";
export const mcpResource = (env: Env): string => `${env.PUBLIC_URL}/mcp`;

export const CODE_MINUTES = 10;
/** Wrong codes before a code stops working; with CODES_AN_HOUR (src/pages/account.tsx) that is 15 guesses an hour for one address. */
export const CODE_TRIES = 3;

/** Workers cannot reach private addresses, so plain fetch is enough; a redirect is returned, never followed. */
const fetchClientMetadata = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
	const url = new URL(input instanceof Request ? input.url : input);
	if (url.protocol !== "https:") throw new TypeError("client metadata must be https");
	return fetch(input, { ...init, redirect: "manual" });
};

/** The plugin's own HTTP endpoints: only our pages start and finish a sign-in (src/pages/account.tsx), so each passes SIGN_IN_ALLOW and our csrf check. */
export const CODE_PATHS = [
	"/email-otp/send-verification-otp",
	"/email-otp/check-verification-otp",
	"/email-otp/verify-email",
	"/email-otp/change-email",
	"/email-otp/request-email-change",
	"/email-otp/request-password-reset",
	"/email-otp/reset-password",
	"/forget-password/email-otp",
	"/sign-in/email-otp",
];
/** A provider sign-in starts on our page too; its callback (/callback/:id) stays open. Provider tokens are never kept, so nothing hands one out. */
export const PROVIDER_PATHS = ["/sign-in/social", "/link-social", "/unlink-account", "/get-access-token", "/refresh-token", "/account-info"];

/** Core endpoints nothing here uses: the account is changed and deleted from the panel (src/panel/api.ts), and there are no passwords. */
export const UNUSED_PATHS = ["/update-user", "/change-email", "/delete-user", "/delete-user/callback", "/change-password", "/set-password", "/request-password-reset", "/reset-password", "/reset-password/:token", "/verify-email", "/send-verification-email", "/sign-up/email", "/sign-in/email"];

/** Sign-in needs only who the person is: a provider's tokens for them are never written. */
const NO_PROVIDER_TOKENS = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null };

export { PROVIDERS, type Provider };

const credentials = (env: Env): Record<Provider, { clientId?: string; clientSecret?: string }> => ({
	google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
	github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
});

/** The providers whose client id and secret are both set. */
export const providersOn = (env: Env): Provider[] => PROVIDERS.filter((id) => credentials(env)[id].clientId && credentials(env)[id].clientSecret);

/**
 * Every provider must vouch for the address: a new account is made by address, so an unverified one could be made ahead of its owner
 * (a code sign-in by the owner then drops the link: revokeUnprovenAccountAccess, src/app.test.ts). Its picture is not kept.
 */
const socialProvidersOf = (env: Env) =>
	Object.fromEntries(
		providersOn(env).map((id) => [
			id,
			{
				clientId: credentials(env)[id].clientId ?? "",
				clientSecret: credentials(env)[id].clientSecret ?? "",
				requireEmailVerification: true,
				mapProfileToUser: () => ({ image: undefined }),
				...(id === "github" ? {} : { prompt: "select_account" as const }),
			},
		]),
	);

export { maySignIn };

/** How a new account came: a provider's callback (`/callback/:id`) names the provider; every other way in is a code by mail. */
const signUpOf = (context: { params?: Record<string, string | undefined> } | null): SignUp => PROVIDERS.find((id) => id === context?.params?.id) ?? "code";

const codeMail = (email: string, code: string, origin: string) =>
	notice(email, `${code} is your Mailvalet sign-in code`, [`Your Mailvalet sign-in code is ${code}.`, `It works for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this mail.`], {
		"OTP-Token": formatOtpToken(code, origin),
	});

/** Sends the code after the page has answered, so the answer's timing tells nothing; a local run without a mail server prints it. */
async function sendCode(env: Env, send: Transport | null, email: string, code: string): Promise<void> {
	if (!send) {
		if (new URL(env.PUBLIC_URL).hostname === "localhost") console.log(`sign-in code for ${email}: ${code}`);
		return;
	}
	await later(send(codeMail(email, code, new URL(env.PUBLIC_URL).origin)).catch((error: unknown) => logFailure("sign_in_mail_failed", error)));
}

/** A new account: an address SIGN_IN_ALLOW leaves out gets none, and past the hourly cap for everyone nobody does. */
const mayMakeAccount = async (env: Env, email: string): Promise<boolean> =>
	maySignIn(env, email) && (await mayTry(env.DB, everyone("sign-up"), ALL_SIGN_UPS_AN_HOUR, nowSeconds()));

const authOptions = (env: Env, send: Transport | null = mailOn(env) ? smtp(env) : null) => ({
	baseURL: env.PUBLIC_URL,
	basePath: AUTH_PATH,
	secret: env.AUTH_SECRET,
	database: env.DB,
	// migrations/ owns the schema; the runtime check reads every table's columns on each new isolate.
	advanced: { database: { validateSchema: false } },
	// The JWT plugin's own /token would hand a session JWT that could pass as an access token.
	disabledPaths: ["/token", ...CODE_PATHS, ...PROVIDER_PATHS, ...UNUSED_PATHS],
	// How recent a sign-in must be is ours to say (`recent`, src/auth/session.ts): the panel lists a browser's sessions at any age.
	session: { freshAge: 0 },
	// A failed provider sign-in lands on our page, which says so.
	onAPIError: { errorURL: "/sign-in" },
	socialProviders: socialProvidersOf(env),
	// A provider account opens only the Mailvalet account it was linked to, never another one by its address: a provider's
	// "verified" is a past fact (an old work address, a domain that changed hands), and a code to the mailbox is the proof that
	// counts. The person links a provider from the panel while signed in (src/panel/api.ts), with whatever address it has.
	account: { accountLinking: { disableImplicitLinking: true, allowDifferentEmails: true } },
	databaseHooks: {
		user: {
			// The second wall behind the sign-in page.
			create: {
				before: async (user: { email: string }) => ((await mayMakeAccount(env, user.email)) ? { data: user } : false),
				after: async (_user: unknown, context: { params?: Record<string, string | undefined> } | null) => count(env, { event: "account_created", via: signUpOf(context) }),
			},
		},
		account: {
			create: { before: async (account: Record<string, unknown>) => ({ data: { ...account, ...NO_PROVIDER_TOKENS } }) },
			update: { before: async (account: Record<string, unknown>) => ({ data: { ...account, ...NO_PROVIDER_TOKENS } }) },
		},
		session: {
			// Every way in ends here (a code, a provider account, a link made long ago), so this is where SIGN_IN_ALLOW is read for
			// the account itself. A session keeps who and until when. Where the browser was and what it was are not written down.
			create: {
				before: async <S extends { userId: string }>(session: S) => ((await stillAllowed(env, session.userId)) ? { data: { ...session, ipAddress: null, userAgent: null } } : false),
				// Every new sign-in is told in the person's Telegram chat, with a way to lock the account (src/telegram/alerts.ts).
				after: async (session: { userId: string }) => later(alertSignIn(env, session.userId, nowSeconds()).catch((error: unknown) => logFailure("telegram_alert_failed", error))),
			},
		},
	},
	plugins: [
		emailOTP({
			expiresIn: CODE_MINUTES * 60,
			allowedAttempts: CODE_TRIES,
			storeOTP: "hashed" as const,
			sendVerificationOTP: async ({ email, otp, type }: { email: string; otp: string; type: string }) => {
				if (type === "sign-in") await sendCode(env, send, email, otp);
			},
		}),
		jwt({ disableSettingJwtHeader: true }),
		mcp({
			loginPage: "/sign-in",
			consentPage: "/consent",
			resource: mcpResource(env),
			// Most MCP clients still register themselves; consent is still asked of the person.
			allowDynamicClientRegistration: true,
			allowUnauthenticatedClientRegistration: true,
			// Desktop agents come back to http://localhost; the default "web" refuses that address.
			clientRegistrationDefaultApplicationType: "infer",
		}),
		cimd({ fetchClientMetadataResource: fetchClientMetadata, metadataProfile: "mcp-2026-07-28" }),
	],
});

export type Auth = ReturnType<typeof betterAuth<ReturnType<typeof authOptions>>>;

/** Settled instances only: workerd drops a promise whose request ended before it settled, and a shared pending context would then fail every later request in the isolate. */
const ready = new WeakMap<Env, Auth>();

export async function authFor(env: Env): Promise<Auth> {
	const kept = ready.get(env);
	if (kept) return kept;
	const auth = betterAuth(authOptions(env));
	await auth.$context;
	ready.set(env, auth);
	return auth;
}

export { authOptions };
